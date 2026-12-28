import cases from "../evals/prompts.json";
import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:test";
import worker from "../src/index";

const ENDPOINT = "https://example.com/mcp";

type TestEnv = { DB: D1Database; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL: string; HYPERDRIVE: Hyperdrive; HYPERDRIVE_DEDICATED: Hyperdrive; SETTINGS_CACHE: KVNamespace; AI: any; EMBEDDING_MODE?: string; USER_STATE: any };

function getEnv(): TestEnv {
  const base = env as unknown as Partial<TestEnv>;
  return {
    DB: base.DB as D1Database,
    BETTER_AUTH_SECRET: base.BETTER_AUTH_SECRET ?? "test-secret-at-least-32-chars-long-0000",
    BETTER_AUTH_URL: base.BETTER_AUTH_URL ?? "https://example.com",
    // The workerd suite has no Postgres, so the sales tools must report a clear
    // error instead of crashing the isolate.
    HYPERDRIVE: { connectionString: "" } as Hyperdrive,
    HYPERDRIVE_DEDICATED: { connectionString: "" } as Hyperdrive,
    SETTINGS_CACHE: (base as any).SETTINGS_CACHE ?? ({ get: async () => null, put: async () => {}, delete: async () => {} } as unknown as KVNamespace),
    AI: (base as any).AI ?? { run: async () => { throw new Error('AI binding should not be called in tests; use EMBEDDING_MODE=test'); } },
    EMBEDDING_MODE: 'test',
    USER_STATE: (base as any).USER_STATE as any,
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
  for (const sql of MIGRATION_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.prepare(sql).run();
  }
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
  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  const json = dataLine ? JSON.parse(dataLine.slice("data: ".length)) : (text ? JSON.parse(text) : {});
  return { res, json, text };
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256B64url(input: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return b64url(new Uint8Array(hash));
}

function randomString(n = 32): string {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

function getSetCookies(res: Response): string[] {
  const anyHeaders = res.headers as unknown as { getAll?: (name: string) => string[] };
  if (typeof anyHeaders.getAll === "function") {
    const all = anyHeaders.getAll("set-cookie");
    if (all?.length) return all;
  }
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

function mergeCookies(...responses: Response[]): string {
  const jar: Record<string, string> = {};
  for (const r of responses) {
    for (const sc of getSetCookies(r)) {
      const pair = sc.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq > 0) jar[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
    }
  }
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * A CIMD client is not pre-registered in the database: its `client_id` is an
 * HTTPS URL and the OAuth server fetches that URL for the metadata document.
 * We intercept that one fetch so the test never touches the network. Each test
 * uses a fresh URL, because the server caches a registered CIMD client in D1.
 */
const REDIRECT_URI = "https://client.example.com/callback";

function newClientId(): string {
  return `https://client.example.com/client-${randomString(8).toLowerCase()}.json`;
}

// The metadata documents served by the stubbed fetch, keyed by client_id URL.
// A module-level map (rather than one stub per test) matters because the auth
// instance, and the CIMD fetcher it captured, are created once per isolate.
const metadataDocuments = new Map<string, unknown>();
const metadataFetches: string[] = [];
let metadataFetchInstalled = false;

function installMetadataFetch() {
  if (metadataFetchInstalled) return;
  metadataFetchInstalled = true;
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    metadataFetches.push(url);
    const doc = metadataDocuments.get(url);
    if (doc) {
      return new Response(JSON.stringify(doc), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    // Nothing else in this flow should reach the network.
    if (realFetch) {
      try {
        return await realFetch(input, init);
      } catch {
        // fall through to 404
      }
    }
    return new Response(null, { status: 404 });
  });
}

function clientMetadataDocument(clientId: string, baseUrl: string) {
  return {
    client_id: clientId,
    client_name: "Test MCP Client",
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope: "openid profile",
    resource: `${baseUrl}/mcp`,
  };
}

function stubClientMetadataFetch(clientId: string, metadata: unknown) {
  metadataDocuments.set(clientId, metadata);
  installMetadataFetch();
}

/**
 * Drives the real CIMD flow end to end and returns the issued access token.
 * `beforeTokenExchange` runs after consent, right before the token request.
 */
async function runOAuthFlow(
  testEnv: TestEnv,
  beforeTokenExchange?: () => Promise<void>,
): Promise<{ accessToken: string }> {
  const baseUrl = testEnv.BETTER_AUTH_URL.trim();
  const clientId = newClientId();
  stubClientMetadataFetch(clientId, clientMetadataDocument(clientId, baseUrl));

  // 1) Sign up (creates session).
  const email = `oauth-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  const password = "correct-horse-battery-staple";
  const signUpRes = await worker.fetch(
    new Request(`${baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: JSON.stringify({ name: "OAuth User", email, password }),
    }),
    testEnv,
    {} as ExecutionContext,
  );
  expect(signUpRes.status, `sign-up failed: ${await signUpRes.clone().text()}`).toBe(200);
  const cookie = mergeCookies(signUpRes);
  expect(cookie).toContain("=");

  // 2) PKCE.
  const codeVerifier = randomString(48);
  const codeChallenge = await sha256B64url(codeVerifier);
  const state = randomString(16);

  // 3) Authorize (logged in) with a URL client_id. The server must fetch and
  //    register the metadata document; no oauthClient row is seeded here.
  const authorizeUrl = new URL(`${baseUrl}/api/auth/oauth2/authorize`);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", REDIRECT_URI);
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("scope", "openid profile");
  authorizeUrl.searchParams.set("code_challenge", codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  authorizeUrl.searchParams.set("resource", `${baseUrl}/mcp`);

  let currentRes = await worker.fetch(
    new Request(authorizeUrl.toString(), { method: "GET", headers: { cookie }, redirect: "manual" }),
    testEnv,
    {} as ExecutionContext,
  );

  // Follow redirects until consent (or a direct client callback if the server
  // auto-consents).
  let consentUrl: URL | null = null;
  let directCode: string | null = null;
  let location = currentRes.headers.get("location");
  for (let i = 0; i < 6 && location; i++) {
    const abs = new URL(location, baseUrl);
    if (abs.pathname === "/consent") {
      consentUrl = abs;
      break;
    }
    if (abs.origin === "https://client.example.com") {
      directCode = abs.searchParams.get("code");
      consentUrl = null;
      location = abs.toString();
      break;
    }
    currentRes = await worker.fetch(
      new Request(abs.toString(), { method: "GET", headers: { cookie }, redirect: "manual" }),
      testEnv,
      {} as ExecutionContext,
    );
    location = currentRes.headers.get("location");
  }

  expect(
    metadataFetches.filter((u) => u === clientId).length,
    `the CIMD metadata document was never fetched; fetches: ${metadataFetches.join(", ")}`,
  ).toBeGreaterThan(0);

  let code: string | null = directCode;
  if (!code) {
    expect(consentUrl, "authorize did not redirect to /consent").toBeTruthy();
    const oauthQuery = consentUrl
      ? (consentUrl.searchParams.get("oauth_query") ?? consentUrl.search.slice(1))
      : authorizeUrl.search.slice(1);

    // 4) Consent.
    const consentRes = await worker.fetch(
      new Request(`${baseUrl}/api/auth/oauth2/consent`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, origin: baseUrl },
        body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
        redirect: "manual",
      }),
      testEnv,
      {} as ExecutionContext,
    );
    const consentText = await consentRes.text();
    let redirectTarget = consentRes.headers.get("location");
    if (!redirectTarget) {
      try {
        const body = JSON.parse(consentText) as Record<string, unknown>;
        const candidate =
          body.url ??
          body.redirectTo ??
          body.redirect_uri ??
          (typeof body.redirect === "string" ? body.redirect : null);
        redirectTarget = typeof candidate === "string" ? candidate : null;
      } catch {
        // ignore
      }
    }
    expect(
      redirectTarget,
      `consent did not redirect. status=${consentRes.status} body=${consentText}`,
    ).toBeTruthy();
    const redirectUrl = new URL(redirectTarget as string, baseUrl);
    expect(
      redirectUrl.searchParams.get("error"),
      `oauth error: ${redirectUrl.searchParams.get("error_description")}`,
    ).toBeNull();
    code = redirectUrl.searchParams.get("code");
    expect(code, `no code in redirect ${redirectTarget}`).toBeTruthy();
    expect(redirectUrl.searchParams.get("state")).toBe(state);
  }

  await beforeTokenExchange?.();

  // 5) Token exchange as a public client: client_id only, no client_secret,
  //    with the PKCE verifier.
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code: code as string,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: codeVerifier,
    resource: `${baseUrl}/mcp`,
  });
  const tokenRes = await worker.fetch(
    new Request(`${baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: baseUrl },
      body: tokenBody.toString(),
    }),
    testEnv,
    {} as ExecutionContext,
  );
  const tokenText = await tokenRes.text();
  expect(tokenRes.status, `token exchange failed: ${tokenText}`).toBe(200);
  const tokenJson = JSON.parse(tokenText) as { access_token?: string };
  expect(typeof tokenJson.access_token).toBe("string");
  return { accessToken: tokenJson.access_token as string };
}

describe("complete OAuth flow with a CIMD client (end-to-end)", () => {
  it("authorize -> consent -> token exchange -> authenticated /mcp initialize + tool call", async () => {
    const testEnv = getEnv();
    await ensureSchema(testEnv.DB);

    const { accessToken } = await runOAuthFlow(testEnv);

    // 6) Authenticated MCP initialize.
    const { res: initRes, json: initJson } = await rpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0" },
        },
      },
      accessToken,
    );
    expect(initRes.status, `initialize failed: ${JSON.stringify(initJson)}`).toBe(200);
    expect(
      (initJson as { result?: { serverInfo?: { name?: string } } }).result?.serverInfo?.name,
    ).toBe("learn-mcp-step-21");

    // 7) Tool call works end-to-end (proves bearer verification + identity resolution).
    const { res: callRes, json: callJson } = await rpc(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_company_members", arguments: {} } },
      accessToken,
    );
    expect(callRes.status, `tools/call failed: ${JSON.stringify(callJson)}`).toBe(200);
    expect(callJson).toHaveProperty("result");

    // 8) The tools are advertised with the right read/write annotations.
    const { json: listJson } = await rpc(
      { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} },
      accessToken,
    );
    type ToolInfo = { name: string; _meta?: { ui?: { resourceUri?: string } }; inputSchema: { properties?: Record<string, unknown> }; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };
    const tools = ((listJson as { result?: { tools?: ToolInfo[] } }).result?.tools ?? []);
    expect(new Set(cases.map(row => row.id)).size).toBe(30);
    for (const row of cases) {
      const tool = tools.find(t => t.name === row.expected_tool);
      expect(tool, row.expected_tool).toBeDefined();
      expect(tool?.annotations?.readOnlyHint === true, row.expected_tool).toBe(row.read_only);
      expect(tool?._meta?.ui?.resourceUri ?? null, row.expected_tool).toBe(row.expected_widget);
    }
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(JSON.stringify(tool.inputSchema), tool.name)
        .not.toMatch(/"(org_id|orgId|user_id|userId|company_id|companyId|tenant_id|tenantId)"\s*:/);
    }
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "add_policy_document",
      "add_to_draft",
      "answer_business_question",
      "approve_report",
      "bulk_import_orders",
      "cancel_report",
      "clear_draft",
      "compare_designs",
      "confirm_report",
      "create_order",
      "create_purchase_order",
      "describe_schema",
      "find_products",
      "generate_sales_report",
      "get_company_settings",
      "get_import_status",
      "get_my_plan",
      "get_purchase_order",
      "get_report_status",
      "get_sales_summary",
      "invite_member",
      "list_company_members",
      "list_inventory_products",
      "list_my_companies",
      "list_orders",
      "list_recent_events",
      "list_suppliers",
      "open_order_form",
      "open_reorder_form",
      "receive_stock",
      "remove_member",
      "search_sales_policy",
      "show_inventory_dashboard",
      "show_sales_dashboard",
      "start_sales_report",
      "submit_draft",
      "subscribe_events",
      "unsubscribe_events",
      "update_company_playbook",
      "update_company_settings",
      "upgrade_plan",
      "view_draft",
    ].sort());
    for (const name of [
      "answer_business_question",
      "compare_designs",
      "describe_schema",
      "find_products",
      "get_company_settings",
      "get_import_status",
      "get_report_status",
      "get_sales_summary",
      "list_company_members",
      "list_my_companies",
      "list_orders",
      "open_order_form",
      "search_sales_policy",
      "show_sales_dashboard",
      "view_draft",
    ]) {
      expect(tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint).toBe(true);
    }
    const bulkImport = tools.find((tool) => tool.name === "bulk_import_orders");
    expect(bulkImport?.annotations?.readOnlyHint).toBe(false);
    const create = tools.find((tool) => tool.name === "create_order");
    expect(create?.annotations?.readOnlyHint).toBe(false);
    expect(create?.annotations?.destructiveHint).toBe(false);
    const remove = tools.find((tool) => tool.name === "remove_member");
    expect(remove?.annotations?.destructiveHint).toBe(true);
    const addDraft = tools.find((tool) => tool.name === "add_to_draft");
    expect(addDraft?.annotations?.readOnlyHint).toBe(false);
    expect(addDraft?.annotations?.destructiveHint).toBe(false);
    const submitDraft = tools.find((tool) => tool.name === "submit_draft");
    expect(submitDraft?.annotations?.readOnlyHint).toBe(false);
    const clearDraft = tools.find((tool) => tool.name === "clear_draft");
    expect(clearDraft?.annotations?.destructiveHint).toBe(true);

    // 9) With no Hyperdrive connection string in this test environment, a sales
    // tool returns a readable error instead of crashing the isolate (the env
    // reports the missing binding, or the pg stub refuses the connection,
    // either of which is clear).
    const { json: schemaJson } = await rpc(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "describe_schema", arguments: {} } },
      accessToken,
    );
    type CallResult = { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    const schemaResult = (schemaJson as CallResult).result;
    expect(schemaResult?.isError).toBe(true);
    const msg = schemaResult?.content?.[0]?.text ?? "";
    expect(msg).toBe("The tool failed: The database is not configured for this environment.");
  });

  it("replaces a signing key the current secret cannot decrypt instead of returning an empty 500", async () => {
    const testEnv = getEnv();
    await ensureSchema(testEnv.DB);

    // A key written by a different BETTER_AUTH_SECRET: the ciphertext is valid
    // hex but cannot authenticate under the secret this Worker is using.
    await testEnv.DB.prepare(`DELETE FROM jwks`).run();
    await testEnv.DB.prepare(
      `INSERT INTO jwks (id, publicKey, privateKey, createdAt, alg, crv) VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind("stale-key", "{}", JSON.stringify("deadbeef"), new Date().toISOString(), "EdDSA", "Ed25519")
      .run();

    const { accessToken } = await runOAuthFlow(testEnv);
    expect(typeof accessToken).toBe("string");

    const stale = await testEnv.DB.prepare(`SELECT id FROM jwks WHERE id = ?`)
      .bind("stale-key")
      .first();
    expect(stale, "the stale signing key should have been removed").toBeNull();
    const fresh = await testEnv.DB.prepare(`SELECT COUNT(*) AS n FROM jwks`).first<{ n: number }>();
    expect(fresh?.n).toBe(1);
  });
});
