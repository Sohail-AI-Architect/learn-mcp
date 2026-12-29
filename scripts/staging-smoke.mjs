import { pathToFileURL } from "node:url";

function check(ok, stage) {
  if (!ok) throw new Error(stage);
}

async function decode(response, id) {
  check(response.status === 200, "MCP status");
  const body = await response.text();
  const frames = response.headers.get("content-type")?.startsWith("text/event-stream")
    ? body.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).filter(Boolean)
    : [body];
  const frame = frames.map(line => JSON.parse(line)).find(value => value.id === id);
  check(frame?.jsonrpc === "2.0" && !frame.error && frame.result && !frame.result.isError, "MCP response");
  return frame.result;
}

export async function smoke(env, send = fetch) {
  const { STEP, TOKEN_A, TOKEN_B, CUSTOMER_A, CUSTOMER_B } = env;
  check(["18", "19", "20", "21"].includes(STEP), "staging target");
  check(TOKEN_A && TOKEN_B && TOKEN_A !== TOKEN_B, "two staging tokens");
  check([CUSTOMER_A, CUSTOMER_B].every(x => typeof x === "string" && /^[\w-]{1,64}$/.test(x))
    && CUSTOMER_A !== CUSTOMER_B, "two distinct fixture customers");
  // Once this environment belongs to Step 21, never send its credentials to a legacy step.
  check(STEP === "21" || !env.MCP_STAGING_SUBDOMAIN_21, "staging credential scope");
  const origin = STEP === "21"
    ? (await import("../step-21-capstone-mcp-app/scripts/staging-target.ts")).stagingOrigin(env.MCP_STAGING_SUBDOMAIN_21)
    : "https://learn-mcp-step-" + STEP + "-staging.raziasohail1987.workers.dev";
  const request = (path, init = {}) => send(origin + path, {
    ...init, redirect: "error", signal: AbortSignal.timeout(12000),
  });
  check((await request("/_staging/ready")).status === 204, "staging bindings");
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const call = (method, params, id) => JSON.stringify({ jsonrpc: "2.0", method, params, id });
  const post = body => request("/mcp", { method: "POST", headers: { ...headers }, body });
  const denied = await post(call("tools/list", {}, 0));
  check(denied.status === 401 && /^Bearer\b/i.test(denied.headers.get("www-authenticate")), "authentication");
  for (const [token, own, other] of [[TOKEN_A, CUSTOMER_A, CUSTOMER_B], [TOKEN_B, CUSTOMER_B, CUSTOMER_A]]) {
    headers.authorization = "Bearer " + token;
    const hello = await post(call("initialize", {
      protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "staging-check", version: "1" },
    }, 1));
    const { protocolVersion, capabilities } = await decode(hello, 1);
    check(protocolVersion && capabilities?.tools, "tool capability");
    headers["mcp-protocol-version"] = protocolVersion;
    const session = hello.headers.get("mcp-session-id");
    if (session) headers["mcp-session-id"] = session;
    check((await post(call("notifications/initialized", {}))).ok, "initialized notification");
    const list = await decode(await post(call("tools/list", {}, 2)), 2);
    check(list.tools.some(t => t.name === "list_orders" && t.inputSchema?.properties?.customer_id &&
      t.annotations?.readOnlyHint === true), "list_orders schema");
    for (const [id, customer_id] of [[3, own], [4, other]]) {
      const result = await decode(await post(call("tools/call", {
        name: "list_orders", arguments: { customer_id, limit: 1 },
      }, id)), id);
      const rows = result.structuredContent?.orders;
      check(Array.isArray(rows) && (id === 3
        ? rows.length === 1 && rows[0].customer_id === own && Boolean(rows[0].order_id)
        : rows.length === 0 && result.structuredContent.hasMore === false), "tenant visibility");
      check(!JSON.stringify(result).includes(other), "foreign customer in response");
    }
    delete headers["mcp-session-id"];
    delete headers["mcp-protocol-version"];
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await smoke(process.env);
    console.log("Staging bindings, MCP discovery and both tenant boundaries passed.");
  } catch {
    // Avoid logging response bodies, exceptions with request metadata or customer IDs.
    console.error("Staging smoke failed. Check provisioning, fixture ownership and staging authorization.");
    process.exitCode = 1;
  }
}
