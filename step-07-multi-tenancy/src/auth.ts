import { betterAuth } from "better-auth";
import { symmetricDecrypt } from "better-auth/crypto";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { Kysely } from "kysely";
import { D1Dialect } from "kysely-d1";
import { createCimdFetch } from "./cimd-fetch";

export type AuthEnv = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
};

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH = "SHA-256";
const PBKDF2_KEYLEN = 32; // bytes

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Fast password hasher using Web Crypto PBKDF2 (native in Workers).
 * Better Auth's default pure-JS scrypt routinely exceeds the 10ms CPU limit on
 * Cloudflare Workers, which surfaces as Error 1102 on sign-in/sign-up/authorize.
 * The format is self-describing so verify can read the iteration count.
 */
async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: PBKDF2_HASH },
    key,
    PBKDF2_KEYLEN * 8,
  );
  return `pbkdf2:${PBKDF2_ITERATIONS}:${toBase64(salt)}:${toBase64(new Uint8Array(bits))}`;
}

async function verifyPassword(data: { hash: string; password: string }): Promise<boolean> {
  try {
    const [scheme, iterStr, saltB64, expectedB64] = data.hash.split(":");
    if (scheme !== "pbkdf2" || !iterStr || !saltB64 || !expectedB64) return false;
    const iterations = Number(iterStr);
    if (!Number.isFinite(iterations) || iterations <= 0) return false;
    const salt = fromBase64(saltB64);
    const expected = fromBase64(expectedB64);
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(data.password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: PBKDF2_HASH },
      key,
      expected.length * 8,
    );
    const actual = new Uint8Array(bits);
    if (actual.length !== expected.length) return false;
    // Constant-time-ish comparison to avoid leaking mismatch position.
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= (actual[i] ?? 0) ^ (expected[i] ?? 0);
    return diff === 0;
  } catch {
    return false;
  }
}

function buildAuth(env: AuthEnv, baseURL: string, secret: string) {
  const db = new Kysely<unknown>({ dialect: new D1Dialect({ database: env.DB }) });
  const origin = new URL(baseURL).origin;

  return betterAuth({
    baseURL,
    secret,
    database: { db, type: "sqlite" },
    emailAndPassword: {
      enabled: true,
      // Use native Web Crypto PBKDF2 instead of Better Auth's default pure-JS
      // scrypt, which is too CPU-expensive for Cloudflare Workers' 10ms budget.
      password: {
        hash: hashPassword,
        verify: verifyPassword,
      },
    },
    // The MCP/JWT plugins replace session-token style auth for the MCP resource;
    // disable the session-JWT header paths per Better Auth MCP guidance.
    disabledPaths: ["/token"],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        // Allow MCP clients (Claude, ChatGPT) to register themselves dynamically.
        // CIMD is also enabled below, but DCR keeps the connect flow working for
        // clients that use RFC 7591 registration.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // Where a human signs in / consents during the OAuth flow.
        loginPage: "/sign-in",
        consentPage: "/consent",
        // The protected resource identifier. Must match the URL clients use.
        resource: `${origin}/mcp`,
        // Stamp the active company into the access token so the MCP resource can
        // know which company the user chose when they connected. The value is
        // trusted only after token verification; membership/role are still
        // re-checked against the DB on every request.
        //
        // This runs at token-issuance time (during the OAuth code exchange), not
        // per MCP tool call. It must NEVER throw: a failure here would break the
        // token exchange and strand the user right after consent. If no active org
        // is known yet (common on first sign-in, before /mcp creates one), we just
        // omit org_id and let /mcp resolve/create it from the verified user.
        customAccessTokenClaims: async ({ user }) => {
          if (!user?.id) return {};
          try {
            const row = (await (db as Kysely<any>)
              .selectFrom("session")
              .select("activeOrganizationId")
              .where("userId", "=", user.id)
              .orderBy("createdAt", "desc")
              .limit(1)
              .executeTakeFirst()) as { activeOrganizationId: string | null } | undefined;
            return row?.activeOrganizationId ? { org_id: row.activeOrganizationId } : {};
          } catch {
            // Never block token issuance on the org claim; /mcp resolves identity.
            return {};
          }
        },
      }),
      cimd({
        // Custom fetcher: refuses redirects, allows 304 revalidation, blocks
        // private hosts. See src/cimd-fetch.ts and its tests.
        fetchClientMetadataResource: createCimdFetch() as never,
        metadataProfile: "mcp-2026-07-28",
      }),
      organization({
        // A first-time user gets a personal company (created in ensurePersonalOrg).
        allowUserToCreateOrganization: true,
      }),
    ],
  });
}

/**
 * Build (or reuse) the Better Auth instance for this Worker isolate.
 * The instance is cached per (baseURL, secret, D1 binding) to avoid re-building
 * plugins on every request, which would add avoidable CPU overhead on the
 * Workers 10ms limit. No per-request user/session data is cached here.
 */

let cached:
  | { key: string; db: D1Database; auth: ReturnType<typeof buildAuth> }
  | null = null;
export function createAuth(env: AuthEnv) {
  // Trim defensively: a trailing \r or \n from shell piping would corrupt
  // discovery URLs and break OAuth redirects.
  const baseURL = env.BETTER_AUTH_URL.trim();
  const secret = env.BETTER_AUTH_SECRET.trim();
  const key = `${baseURL}\0${secret}`;
  if (cached && cached.key === key && cached.db === env.DB) return cached.auth;
  const auth = buildAuth(env, baseURL, secret);
  cached = { key, db: env.DB, auth };
  return auth;
}

export type AppAuth = ReturnType<typeof createAuth>;

/**
 * Drop JWT signing keys the current secret cannot decrypt.
 *
 * Better Auth stores the JWT signing key in D1 with its private half encrypted
 * by BETTER_AUTH_SECRET. Rotate that secret (or point a deployment at a new
 * value) and the old key can no longer be decrypted, so the token exchange
 * throws "Failed to decrypt private key" and answers with an opaque HTTP 500
 * *after* the user has already consented. The documented remedy is to remove
 * the stale JWKS row; the plugin then mints a fresh key on the next signing
 * call. Doing it here, before `/oauth2/token` runs, means a secret rotation
 * repairs itself on the next connection instead of stranding the user.
 *
 * Returns the number of keys removed. A returned 0 means nothing was stale.
 */
export async function removeUndecryptableSigningKeys(auth: AppAuth): Promise<number> {
  const context = await auth.$context;
  const keys = await context.adapter.findMany<{ id: string; privateKey: string }>({ model: "jwks" });
  if (keys.length === 0) return 0;

  let stale = false;
  for (const key of keys) {
    let stored: unknown;
    try {
      stored = JSON.parse(key.privateKey);
    } catch {
      stale = true;
      break;
    }
    // With jwks.disablePrivateKeyEncryption the column holds a JWK object, not
    // an encrypted string; there is nothing to decrypt and nothing to clear.
    if (typeof stored !== "string") continue;
    try {
      await symmetricDecrypt({ key: context.secretConfig, data: stored });
    } catch {
      stale = true;
      break;
    }
  }
  if (!stale) return 0;

  for (const key of keys) {
    await context.adapter.delete({ model: "jwks", where: [{ field: "id", value: key.id }] });
  }
  return keys.length;
}