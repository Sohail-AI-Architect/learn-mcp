import test from "node:test";
import assert from "node:assert/strict";
import { smoke } from "./staging-smoke.mjs";

const env = { STEP: "21", MCP_STAGING_SUBDOMAIN_21: "isolated-pilot", TOKEN_A: "alpha", TOKEN_B: "beta", CUSTOMER_A: "fixture-a", CUSTOMER_B: "fixture-b" };
function fixture(fault) {
  return async (url, options) => {
    assert.equal(new URL(url).hostname, "learn-mcp-step-21-staging.isolated-pilot.workers.dev");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    if (url.endsWith("/ready")) return new Response(null, { status: fault === "bindings" ? 503 : 204 });
    if (!options.headers.authorization) return new Response(null, {
      status: fault === "auth" ? 200 : 401, headers: { "www-authenticate": "Bearer" },
    });
    const { id, params, method } = JSON.parse(options.body);
    const reply = result => {
      const body = JSON.stringify({ jsonrpc: "2.0", id, result });
      return id === 1 ? new Response(body, { headers: { "mcp-session-id": "example" } })
        : new Response("data: " + body + "\n\n", { headers: { "content-type": "text/event-stream" } });
    };
    if (method === "initialize") {
      assert.equal(options.headers["mcp-session-id"], undefined);
      return reply({ capabilities: { tools: {} }, protocolVersion: params.protocolVersion });
    }
    assert.equal(options.headers["mcp-session-id"], "example");
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    if (method === "tools/list") return reply({ tools: [{ name: "list_orders",
      inputSchema: { properties: { customer_id: {} } }, annotations: { readOnlyHint: true } }] });
    assert.equal(method, "tools/call");
    assert.equal(params.name, "list_orders");
    const customer_id = params.arguments.customer_id;
    const own = options.headers.authorization === "Bearer alpha" ? env.CUSTOMER_A : env.CUSTOMER_B;
    const visible = fault === "leak" || (own === customer_id && fault !== "empty");
    return reply({ isError: fault === "tool", structuredContent: {
      orders: visible ? [{ customer_id, order_id: "sample" }] : [], hasMore: false,
    } });
  };
}
test("two distinct sessions, positive and negative reads, JSON and SSE", () => smoke(env, fixture()));
for (const failure of ["bindings", "auth", "leak", "empty", "tool"]) {
  test("rejects " + failure, () => assert.rejects(smoke(env, fixture(failure))));
}
test("no credentials sent for production or identical tokens", async () => {
  let calls = 0;
  for (const changed of [{ STEP: "production" }, { TOKEN_B: env.TOKEN_A }, { CUSTOMER_B: "" }]) {
    await assert.rejects(smoke({ ...env, ...changed }, () => calls++));
  }
  for (const value of [undefined, "", "raziasohail1987", "https://foreign.invalid", "x.y", "a/b", "user@host", "-bad"]) {
    await assert.rejects(smoke({ ...env, MCP_STAGING_SUBDOMAIN_21: value }, () => calls++));
  }
  await assert.rejects(smoke({ ...env, STEP: "20" }, () => calls++));
  assert.equal(calls, 0);
});
