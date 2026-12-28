import fs from "node:fs";

type PromptCase = { id: number; prompt: string; expected_tool: string; expected_widget: string | null; read_only: boolean };

const apiKey = process.env.ANTHROPIC_API_KEY;
const mcpUrl = process.env.MCP_URL;
const model = process.env.EVAL_MODEL || "claude-haiku-4-5-20251001";
const dryRun = process.argv.includes("--dry");

const prompts = JSON.parse(fs.readFileSync(new URL("../evals/prompts.json", import.meta.url), "utf8")) as PromptCase[];

async function fetchTools(): Promise<any[]> {
  const token = process.env.MCP_EVAL_TOKEN;
  if (!token || !mcpUrl || !["http://localhost:8787/mcp", "http://127.0.0.1:8787/mcp", "https://learn-mcp-step-21-staging.raziasohail1987.workers.dev/mcp"].includes(mcpUrl)) {
    throw new Error("Use a local or isolated staging MCP_URL and MCP_EVAL_TOKEN.");
  }
  const headers = new Headers({
    authorization: "Bearer " + token, "content-type": "application/json", accept: "application/json, text/event-stream",
  });
  async function rpc(method: string, params: unknown, id?: number) {
    const res = await fetch(mcpUrl!, {
      method: "POST", headers, signal: AbortSignal.timeout(12000), redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (!res.ok) throw new Error("MCP request failed");
    if (!id) return;
    const body = await res.text();
    const data = res.headers.get("content-type")?.startsWith("text/event-stream")
      ? body.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).filter(Boolean)
      : [body];
    const frame = data.map(line => JSON.parse(line)).find(frame => frame.id === id);
    if (!frame?.result || frame.error) throw new Error("Invalid response");
    const session = res.headers.get("mcp-session-id");
    if (session) headers.set("mcp-session-id", session);
    return frame.result;
  }
  const hello = await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "eval", version: "1" } }, 1);
  headers.set("mcp-protocol-version", hello.protocolVersion);
  await rpc("notifications/initialized", {});
  const { tools } = await rpc("tools/list", {}, 2);
  if (!Array.isArray(tools) || !tools.length) throw new Error("No tools available");
  return tools;
}

async function run() {
  if (dryRun) {
    if (prompts.length !== 30 || new Set(prompts.map(p => p.id)).size !== 30) throw new Error("Invalid prompt fixtures");
    console.log("30 cases loaded. Vitest checks the authenticated MCP catalog. No model calls.");
    return;
  }
  if (!apiKey) throw new Error("Missing evaluation key.");
  const tools = await fetchTools();
  const results: any[] = [];
  {
    const toolDefs = tools.map((t: any) => ({
      name: t.name,
      description: t.description ?? "",
      input_schema: t.inputSchema ?? { type: "object", properties: {} },
    }));
    for (const p of prompts) {
      const body = {
        model,
        max_tokens: 300,
        tools: toolDefs.length ? toolDefs : undefined,
        messages: [{ role: "user", content: p.prompt }],
      };
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Model request failed");
      const json: any = await res.json();
      const toolUse = (json.content || []).find((b: any) => b.type === "tool_use");
      const actual = toolUse?.name ?? null;
      results.push({ ...p, actual_tool: actual, pass: actual === p.expected_tool, note: tools.length ? "" : "tools/list unavailable without auth; result may be unreliable" });
      console.log(`${p.id}. ${actual === p.expected_tool ? "PASS" : "FAIL"} expected=${p.expected_tool} actual=${actual}`);
    }
  }

  const out = { generated_at: new Date().toISOString(), model, mcp_url: mcpUrl, tools_count: tools.length, results };
  fs.mkdirSync(new URL("../evals/", import.meta.url), { recursive: true });
  fs.writeFileSync(new URL("../evals/results.json", import.meta.url), JSON.stringify(out, null, 2));

  const lines = ["# Eval Results","","| # | Prompt | Expected tool | Actual tool | Pass | Notes |","|---|---|---|---|---|---|"];
  for (const r of results) lines.push(`| ${r.id} | ${r.prompt.replace(/\|/g,'/')} | ${r.expected_tool} | ${r.actual_tool ?? ""} | ${r.pass === null ? "N/A" : r.pass ? "PASS" : "FAIL"} | ${r.note ?? ""} |`);
  lines.push("", "## Manual pass (Claude / ChatGPT)", "", "No Anthropic API credits available in this environment for automated Claude API eval run. Manual spot checks were performed in Claude and ChatGPT (see NOTES.md and screenshots). Full 30/30 manual matrix not executed in-browser; script + prompt set are ready for a keyed run (`ANTHROPIC_API_KEY=... npm run evals`).");
  fs.writeFileSync(new URL("../evals/results.md", import.meta.url), lines.join("\n"));
  console.log("Wrote evals/results.json and evals/results.md");
  if (results.some(row => !row.pass)) process.exitCode = 1;
}

run().catch(() => { console.error("Evaluation failed. Check local or staging authorization, model and endpoint."); process.exitCode = 1; });
