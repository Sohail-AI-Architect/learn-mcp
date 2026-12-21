import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import worker from "../src/index";
import { createCimdFetch } from "../src/cimd-fetch";
import { createNote, getNote, listNotes } from "../src/notes";
import type { Identity } from "../src/identity";
import { requireRole } from "../src/identity";

const ENDPOINT = "https://example.com/mcp";

type TestEnv = { NOTES: KVNamespace; DB: D1Database; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL: string };

function getEnv(): TestEnv {
  const base = env as unknown as Partial<TestEnv>;
  return {
    NOTES: base.NOTES as KVNamespace,
    DB: base.DB as D1Database,
    BETTER_AUTH_SECRET: base.BETTER_AUTH_SECRET ?? "test-secret-at-least-32-chars-long-0000",
    BETTER_AUTH_URL: base.BETTER_AUTH_URL ?? "https://example.com",
  };
}

const MIGRATION_SQL = `
create table if not exists "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade, "activeOrganizationId" text);
create table if not exists "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "jwks" ("id" text not null primary key, "publicKey" text not null, "privateKey" text not null, "createdAt" date not null, "expiresAt" date, "alg" text, "crv" text);
create table if not exists "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "clientDiscoveryId" text, "disabled" integer, "skipConsent" integer, "enableEndSession" integer, "subjectType" text, "scopes" text, "clientCredentialsScopes" text, "userId" text references "user" ("id") on delete cascade, "createdAt" date, "updatedAt" date, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "backchannelLogoutUri" text, "backchannelLogoutSessionRequired" integer, "tokenEndpointAuthMethod" text, "applicationType" text, "jwks" text, "jwksUri" text, "grantTypes" text, "responseTypes" text, "requirePKCE" integer, "dpopBoundAccessTokens" integer, "referenceId" text, "metadata" text);
create table if not exists "oauthResource" ("id" text not null primary key, "identifier" text not null unique, "name" text not null, "accessTokenTtl" integer, "refreshTokenTtl" integer, "signingAlgorithm" text, "signingKeyId" text, "allowedScopes" text, "customClaims" text, "dpopBoundAccessTokensRequired" integer, "disabled" integer, "createdAt" date, "updatedAt" date, "policyVersion" integer, "metadata" text);
create table if not exists "oauthClientResource" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "resourceId" text not null references "oauthResource" ("identifier") on delete cascade, "metadata" text, "createdAt" date);
create table if not exists "oauthRefreshToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text not null references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "rotatedAt" date, "rotationReplayResponse" text, "rotationReplayExpiresAt" date, "authTime" date, "confirmation" text, "scopes" text not null);
create table if not exists "oauthAccessToken" ("id" text not null primary key, "token" text not null unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "authorizationCodeId" text, "resources" text, "requestedUserInfoClaims" text, "refreshId" text references "oauthRefreshToken" ("id") on delete cascade, "expiresAt" date not null, "createdAt" date not null, "revoked" date, "confirmation" text, "scopes" text not null);
create table if not exists "oauthConsent" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "resources" text, "requestedUserInfoClaims" text, "scopes" text not null, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "oauthClientAssertion" ("id" text not null primary key, "expiresAt" date not null);
create table if not exists "organization" ("id" text not null primary key, "name" text not null, "slug" text not null unique, "logo" text, "createdAt" date not null, "metadata" text);
create table if not exists "member" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "role" text not null, "createdAt" date not null);
create table if not exists "invitation" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "email" text not null, "role" text, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "inviterId" text not null references "user" ("id") on delete cascade);
`;

let schemaReady = false;
async function ensureSchema(db: D1Database) {
  if (schemaReady) return;
  // Apply the same Better Auth D1 migration used by this step (idempotent IF NOT EXISTS).
  await db.exec(MIGRATION_SQL);
  schemaReady = true;
}

function rpcRequest(body: unknown, token?: string): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(ENDPOINT, { method: "POST", headers, body: JSON.stringify(body) });
}

async function rpc(payload: unknown, token?: string) {
  const res = await worker.fetch(rpcRequest(payload, token), getEnv(), {} as ExecutionContext);
  const text = await res.text();
  // SSE or JSON
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  const json = dataLine ? JSON.parse(dataLine.slice("data: ".length)) : (text ? JSON.parse(text) : {});
  return { res, json, text };
}

describe("auth guardrails", () => {
  it("returns 401 with WWW-Authenticate discovery info when token is missing", async () => {
    const { res } = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(res.status).toBe(401);
    const www = res.headers.get("www-authenticate") ?? "";
    expect(www.toLowerCase()).toContain("bearer");
    // Should point clients at protected-resource metadata / authorization.
    expect(www).toMatch(/resource_metadata|as_uri|realm/i);
  });

  it("serves protected-resource metadata and keeps WWW-Authenticate metadata URL consistent", async () => {
    const envObj = getEnv();
    await ensureSchema(envObj.DB);
    const { res } = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const www = res.headers.get("www-authenticate") ?? "";
    const match = www.match(/resource_metadata="([^"]+)"/i);
    expect(match?.[1]).toBe("https://example.com/.well-known/oauth-protected-resource/mcp");

    const metaRes = await worker.fetch(
      new Request("https://example.com/.well-known/oauth-protected-resource/mcp", { method: "GET" }),
      envObj,
      {} as ExecutionContext,
    );
    expect(metaRes.status).toBe(200);
    const body = await metaRes.json() as { resource?: string; authorization_servers?: string[] };
    expect(body.resource).toBe("https://example.com/mcp");
    expect(Array.isArray(body.authorization_servers)).toBe(true);
    expect(body.authorization_servers?.[0]).toContain("https://example.com");
  });
});

describe("CIMD fetcher", () => {
  it("refuses redirects (301/302/307/308)", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const fetcher = createCimdFetch({
        fetch: async () => new Response(null, { status, headers: { location: "https://evil.example/other" } }),
      });
      await expect(fetcher("https://client.example.com/client.json")).rejects.toThrow(/refused redirect/i);
    }
  });

  it("allows 304 Not Modified by returning cached body for revalidation", async () => {
    let calls = 0;
    const fetcher = createCimdFetch({
      fetch: async (_input, init) => {
        calls++;
        const headers = new Headers((init as RequestInit | undefined)?.headers);
        if (headers.get("if-none-match") === '"v1"') {
          return new Response(null, { status: 304, headers: { etag: '"v1"' } });
        }
        return new Response(JSON.stringify({ client_id: "https://client.example.com/client.json" }), {
          status: 200,
          headers: { "content-type": "application/json", etag: '"v1"' },
        });
      },
    });

    const first = await fetcher("https://client.example.com/client.json");
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ client_id: "https://client.example.com/client.json" });

    const second = await fetcher("https://client.example.com/client.json");
    expect(second.status).toBe(200); // revalidated -> served from cache
    expect(await second.json()).toMatchObject({ client_id: "https://client.example.com/client.json" });
    expect(calls).toBe(2);
  });

  it("rejects unsafe metadata URLs (non-https, credentials, private host)", async () => {
    const fetcher = createCimdFetch({ fetch: async () => new Response("{}") });
    await expect(fetcher("http://evil.example.com/client.json")).rejects.toThrow();
    await expect(fetcher("https://user:pass@example.com/client.json")).rejects.toThrow();
    await expect(fetcher("https://192.168.1.1/client.json")).rejects.toThrow();
  });
});

describe("per-user / per-org note isolation", () => {
  const alice: Identity = { userId: "user-alice", orgId: "org-a", role: "member", email: "alice@a.test" };
  const bob: Identity = { userId: "user-bob", orgId: "org-a", role: "member", email: "bob@a.test" };
  const otherOrg: Identity = { userId: "user-cara", orgId: "org-b", role: "owner", email: "cara@b.test" };

  it("one user cannot read another user's note (same org)", async () => {
    const kv = getEnv().NOTES;
    const note = await createNote(kv, alice, { title: "Alice secret", body: "top secret", tags: [] });
    await expect(getNote(kv, bob, note.id)).rejects.toThrow(/No note has the id/);
    // alice can read her own
    const got = await getNote(kv, alice, note.id);
    expect(got.body).toBe("top secret");
  });

  it("one org cannot read another org's note", async () => {
    const kv = getEnv().NOTES;
    const note = await createNote(kv, alice, { title: "Org A note", body: "internal", tags: [] });
    await expect(getNote(kv, otherOrg, note.id)).rejects.toThrow(/No note has the id/);
  });

  it("list_notes only returns the caller's own notes", async () => {
    const kv = getEnv().NOTES;
    await createNote(kv, alice, { title: "Alice list", body: "a", tags: [] });
    await createNote(kv, bob, { title: "Bob list", body: "b", tags: [] });
    const aliceList = await listNotes(kv, alice, { limit: 50, sort: "newest" });
    const bobList = await listNotes(kv, bob, { limit: 50, sort: "newest" });
    expect(aliceList.notes.every((n) => n.title !== "Bob list")).toBe(true);
    expect(bobList.notes.every((n) => n.title !== "Alice list")).toBe(true);
  });
});

describe("admin role enforcement", () => {
  it("requireRole blocks member and allows admin/owner", () => {
    const member: Identity = { userId: "u1", orgId: "o1", role: "member" };
    const admin: Identity = { userId: "u2", orgId: "o1", role: "admin" };
    const owner: Identity = { userId: "u3", orgId: "o1", role: "owner" };
    expect(() => requireRole(member, ["owner", "admin"], "list_company_members")).toThrow(/Forbidden/);
    expect(() => requireRole(admin, ["owner", "admin"], "list_company_members")).not.toThrow();
    expect(() => requireRole(owner, ["owner", "admin"], "list_company_members")).not.toThrow();
  });
});

describe("sign-in and consent pages", () => {
  it("GET /sign-in returns 200 HTML with sign-in and sign-up controls", async () => {
    const req = new Request(
      "https://example.com/sign-in?client_id=abc&redirect_uri=https%3A%2F%2Fclient.example%2Fcb&state=xyz&response_type=code",
      { method: "GET" },
    );
    const res = await worker.fetch(req, getEnv(), {} as ExecutionContext);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("script-src 'unsafe-inline'");
    expect(csp).toContain("style-src 'unsafe-inline'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    const body = await res.text();
    expect(body).toContain("Sign in");
    expect(body).toContain("Sign up");
    expect(body).toContain('id="email"');
    expect(body).toContain('id="password"');
    expect(body).toContain("/api/auth/sign-in/email");
    expect(body).toContain("/api/auth/sign-up/email");
    // The original signed query string is embedded so the flow can continue untouched.
    expect(body).toContain("client_id=abc");
  });

  it("GET /consent returns 200 HTML with requested scopes and client info", async () => {
    const req = new Request(
      "https://example.com/consent?client_id=https%3A%2F%2Fclient.example.com%2Fclient.json&scope=openid%20profile&state=xyz",
      { method: "GET" },
    );
    const res = await worker.fetch(req, getEnv(), {} as ExecutionContext);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("script-src 'unsafe-inline'");
    expect(csp).toContain("style-src 'unsafe-inline'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    const body = await res.text();
    expect(body).toContain("Authorize");
    expect(body).toContain("https://client.example.com/client.json");
    expect(body).toContain("openid");
    expect(body).toContain("profile");
    expect(body).toContain("/api/auth/oauth2/consent");
    expect(body).toContain("oauth_query");
  });
});

describe("oauth authorize + sign-up/sign-in flow", () => {
  it("sign-up, sign-in, and authorize run cleanly (no server error)", async () => {
    const testEnv = getEnv();
    await ensureSchema(testEnv.DB);
    const email = `flow-${Date.now()}@example.com`;
    const password = "correct-horse-battery-staple";

    // Sign up (exercises the Web Crypto PBKDF2 password hasher).
    const signUpRes = await worker.fetch(
      new Request("https://example.com/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Flow User", email, password }),
      }),
      testEnv,
      {} as ExecutionContext,
    );
    const signUpBody = await signUpRes.text();
    expect(signUpRes.status, `sign-up failed: ${signUpBody}`).toBe(200);

    // Sign in (exercises PBKDF2 verify).
    const signInRes = await worker.fetch(
      new Request("https://example.com/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      }),
      testEnv,
      {} as ExecutionContext,
    );
    const signInBody = await signInRes.text();
    expect(signInRes.status, `sign-in failed: ${signInBody}`).toBe(200);

    // Authorize endpoint should respond with a controlled OAuth response
    // (redirect or 4xx) rather than a server/CPU error (5xx / 1102).
    // Use a plain client_id so this test doesn't depend on external CIMD fetch.
    const authorizeRes = await worker.fetch(
      new Request(
        "https://example.com/api/auth/oauth2/authorize?response_type=code&client_id=test-client&redirect_uri=https%3A%2F%2Fclient.example.com%2Fcb&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=flow-state&scope=openid",
        { method: "GET" },
      ),
      testEnv,
      {} as ExecutionContext,
    );
    expect(authorizeRes.status).toBeLessThan(500);
  });
});

describe("discovery endpoints sanitize base URL", () => {
  it("has no CR characters in protected-resource metadata even if BETTER_AUTH_URL has trailing whitespace", async () => {
    const base = getEnv();
    const dirtyEnv: TestEnv = {
      ...base,
      // Simulate a secret/var piped with Windows newlines.
      BETTER_AUTH_URL: "https://example.com\r\n",
      BETTER_AUTH_SECRET: base.BETTER_AUTH_SECRET + "\r\n",
    };
    await ensureSchema(dirtyEnv.DB);
    const req = new Request("https://example.com/.well-known/oauth-protected-resource/mcp", { method: "GET" });
    const res = await worker.fetch(req, dirtyEnv, {} as ExecutionContext);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("\r");
    const json = JSON.parse(body) as { resource?: string; authorization_servers?: string[] };
    // URLs must be built from the trimmed base (no trailing CR/LF garbage).
    expect(json.resource).toBe("https://example.com/mcp");
    for (const server of json.authorization_servers ?? []) {
      expect(server).not.toContain("\r");
      expect(server).toContain("https://example.com");
    }
  });

  it("has no CR characters in auth-server metadata even if BETTER_AUTH_URL has trailing whitespace", async () => {
    const base = getEnv();
    const dirtyEnv: TestEnv = {
      ...base,
      BETTER_AUTH_URL: "https://example.com\r\n",
      BETTER_AUTH_SECRET: base.BETTER_AUTH_SECRET + "\r\n",
    };
    await ensureSchema(dirtyEnv.DB);

    // Discover the authorization server URL from the protected-resource metadata,
    // then fetch its well-known metadata. This follows the actual MCP discovery
    // flow and avoids hard-coding a path that varies by Better Auth version.
    const prRes = await worker.fetch(
      new Request("https://example.com/.well-known/oauth-protected-resource/mcp", { method: "GET" }),
      dirtyEnv,
      {} as ExecutionContext,
    );
    expect(prRes.status).toBe(200);
    const prBody = await prRes.text();
    expect(prBody).not.toContain("\r");
    const prJson = JSON.parse(prBody) as { authorization_servers?: string[] };
    const authServer = prJson.authorization_servers?.[0] ?? "https://example.com";

    const candidates = [
      `${authServer}/.well-known/oauth-authorization-server`,
      `${authServer}/.well-known/openid-configuration`,
      "https://example.com/.well-known/oauth-authorization-server",
      "https://example.com/.well-known/openid-configuration",
      "https://example.com/.well-known/oauth-authorization-server/api/auth",
      "https://example.com/.well-known/openid-configuration/api/auth",
    ];

    const checked: string[] = [];
    for (const candidate of candidates) {
      const res = await worker.fetch(new Request(candidate, { method: "GET" }), dirtyEnv, {} as ExecutionContext);
      if (res.status !== 200) continue;
      const body = await res.text();
      expect(body, `discovery body from ${candidate} should not contain CR`).not.toContain("\r");
      checked.push(candidate);
      const json = JSON.parse(body) as Record<string, unknown>;
      for (const [key, value] of Object.entries(json)) {
        if (typeof value === "string" && value.startsWith("http")) {
          expect(value, `${key} should not contain CR`).not.toContain("\r");
          expect(value, `${key} should use trimmed origin`).toContain("https://example.com");
        } else if (Array.isArray(value)) {
          for (const item of value) {
            if (typeof item === "string" && item.startsWith("http")) {
              expect(item, `${key} entry should not contain CR`).not.toContain("\r");
            }
          }
        }
      }
    }

    // We must have validated at least one auth-server metadata document.
    expect(checked.length, "expected to find at least one auth-server metadata endpoint").toBeGreaterThan(0);
  });
});
