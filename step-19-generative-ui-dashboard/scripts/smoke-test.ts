/**
 * Smoke test for a deployed Stockroom MCP server.
 * Usage: node --experimental-strip-types scripts/smoke-test.ts <base-url>
 * Checks:
 * - /mcp POST initialize returns 401 with WWW-Authenticate (auth gate)
 * - /.well-known/oauth-protected-resource/mcp returns 200
 * - /mcp POST without auth does not leak tool data
 */
const base = (process.argv[2] || "http://localhost:8787").replace(/\/$/, "");

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
    return true;
  } catch (e) {
    console.error(`FAIL  ${name}: ${(e as Error).message}`);
    return false;
  }
}

async function main() {
  let ok = true;

  ok = await check("POST /mcp returns 401 + WWW-Authenticate", async () => {
    const res = await fetch(`${base}/mcp`, {
      signal: AbortSignal.timeout(12000), redirect: "error",
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "smoke", version: "1.0" } } }),
    });
    const www = res.headers.get("www-authenticate") || "";
    if (res.status !== 401) throw new Error(`expected 401, got ${res.status}`);
    if (!www.toLowerCase().includes("bearer")) throw new Error(`missing WWW-Authenticate Bearer (got: ${www})`);
  }) && ok;

  ok = await check("protected-resource metadata returns 200", async () => {
    const res = await fetch(`${base}/.well-known/oauth-protected-resource/mcp`, { signal: AbortSignal.timeout(12000), redirect: "error" });
    if (res.status !== 200) throw new Error(`expected 200, got ${res.status}`);
    const body = await res.text();
    if (!body.includes("resource")) throw new Error("metadata missing resource field");
  }) && ok;

  ok = await check("unauthenticated /mcp does not expose tools/list result", async () => {
    const res = await fetch(`${base}/mcp`, {
      signal: AbortSignal.timeout(12000), redirect: "error",
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    if (res.status !== 401) throw new Error("Expected an authentication challenge for tools/list");
  }) && ok;

  console.log(ok ? "\nSMOKE: PASS" : "\nSMOKE: FAIL");
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
