import fs from "node:fs";

type PromptCase = { id: number; prompt: string; expected_tool: string; expected_widget: string | null; read_only: boolean };

const apiKey = process.env.ANTHROPIC_API_KEY;
const mcpUrl = process.env.MCP_URL || "https://learn-mcp-step-19.raziasohail1987.workers.dev/mcp";
const model = process.env.EVAL_MODEL || "claude-haiku-4-5-20251001";
const dryRun = process.argv.includes("--dry");

const prompts = JSON.parse(fs.readFileSync(new URL("../evals/prompts.json", import.meta.url), "utf8")) as PromptCase[];

async function fetchTools(): Promise<any[]> {
  // Unauthenticated tools/list will fail on this server (auth required). We still record the attempt.
  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", "accept": "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  const text = await res.text();
  try {
    const json = JSON.parse(text);
    return json?.result?.tools ?? [];
  } catch {
    return [];
  }
}

async function run() {
  const tools = await fetchTools();
  const results: any[] = [];

  if (!apiKey) {
    console.log("No ANTHROPIC_API_KEY set. Writing dry/manual template results.");
    for (const p of prompts) {
      results.push({ ...p, actual_tool: null, pass: null, note: "not run - no ANTHROPIC_API_KEY (see NOTES.md)" });
    }
  } else {
    const toolDefs = tools.map((t: any) => ({
      name: t.name,
      description: t.description ?? "",
      input_schema: t.inputSchema ?? { type: "object", properties: {} },
    }));
    for (const p of prompts) {
      if (dryRun) { results.push({ ...p, actual_tool: null, pass: null, note: "dry run" }); continue; }
      const body = {
        model,
        max_tokens: 300,
        tools: toolDefs.length ? toolDefs : undefined,
        messages: [{ role: "user", content: p.prompt }],
      };
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify(body),
      });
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
}

run().catch((e) => { console.error(e); process.exit(1); });
