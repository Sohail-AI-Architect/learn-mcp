import fs from "node:fs";
import { DASHBOARD_EVAL_PROMPTS } from "../evals/dashboard-prompts.ts";
import { DASHBOARD_INTENTS, INTENT_PLAN, WIDGET_TYPES, type DashboardIntent } from "../src/dashboard.ts";

/**
 * Step 20 dashboard eval.
 *
 * Offline (always):
 *   - every expected intent is a real intent in INTENT_PLAN;
 *   - every expected block is one that intent actually composes;
 *   - every expected tool is one the plan lists;
 *   - ids and prompts are unique, and there are exactly 20 cases.
 *
 * With ANTHROPIC_API_KEY (optional): ask the model to choose an intent for each
 * prompt from the approved list and compare. The server's tools/list needs a
 * signed-in token, so the model gets the intent list rather than live tools;
 * the real tool choice is what the manual browser pass checks.
 *
 * Usage: npm run eval:dashboard            (checks + runs if a key is present)
 *        npm run eval:dashboard -- --check (contract check only)
 */

const checkOnly = process.argv.includes("--check");
const apiKey = process.env.ANTHROPIC_API_KEY;
const model = process.env.EVAL_MODEL || "claude-haiku-4-5-20251001";

type Row = {
  id: number;
  prompt: string;
  expected_intent: string;
  expected_widgets: string[];
  contract_ok: boolean;
  problems: string[];
  actual_intent: string | null;
  pass: boolean | null;
  note: string;
};

const problems: string[] = [];

if (DASHBOARD_EVAL_PROMPTS.length !== 20) problems.push(`expected 20 prompts, found ${DASHBOARD_EVAL_PROMPTS.length}`);
const ids = new Set<number>();
const prompts = new Set<string>();
for (const item of DASHBOARD_EVAL_PROMPTS) {
  if (ids.has(item.id)) problems.push(`duplicate id ${item.id}`);
  ids.add(item.id);
  const key = item.prompt.trim().toLowerCase();
  if (prompts.has(key)) problems.push(`duplicate prompt: ${item.prompt}`);
  prompts.add(key);
}

const rows: Row[] = DASHBOARD_EVAL_PROMPTS.map((item) => {
  const rowProblems: string[] = [];
  if (!DASHBOARD_INTENTS.includes(item.expected_intent as DashboardIntent)) {
    rowProblems.push(`unknown intent ${item.expected_intent}`);
  } else {
    const plan = INTENT_PLAN[item.expected_intent];
    if (!plan.tools.includes(item.expected_tool)) rowProblems.push(`${item.expected_tool} is not in the ${item.expected_intent} plan`);
    for (const widget of item.expected_widgets) {
      if (!WIDGET_TYPES.includes(widget)) rowProblems.push(`unknown widget ${widget}`);
      else if (!plan.widgets.includes(widget)) rowProblems.push(`${widget} is not in the ${item.expected_intent} plan`);
    }
  }
  return {
    id: item.id,
    prompt: item.prompt,
    expected_intent: item.expected_intent,
    expected_widgets: item.expected_widgets,
    contract_ok: rowProblems.length === 0,
    problems: rowProblems,
    actual_intent: null,
    pass: null,
    note: rowProblems.length ? "contract check failed" : "not run (manual browser pass; set ANTHROPIC_API_KEY for model agreement)",
  };
});

for (const row of rows) if (!row.contract_ok) problems.push(`#${row.id}: ${row.problems.join("; ")}`);

async function askModel(prompt: string): Promise<string | null> {
  const body = {
    model,
    max_tokens: 20,
    system:
      "You route sales questions to one dashboard intent. Answer with exactly one word from the list: " +
      `${DASHBOARD_INTENTS.join(", ")}. Intent guide: ${DASHBOARD_INTENTS.map((intent) => `${intent} = ${INTENT_PLAN[intent].example}`).join("; ")}.`,
    messages: [{ role: "user", content: prompt }],
  };
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json", "x-api-key": apiKey!, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Dashboard evaluation failed");
  const json = (await response.json()) as { content?: Array<{ type: string; text?: string }> };
  const text = (json.content ?? []).filter((block) => block.type === "text").map((block) => block.text ?? "").join(" ").trim().toLowerCase();
  const match = DASHBOARD_INTENTS.find((intent) => text.includes(intent));
  return match ?? (text || null);
}

if (!checkOnly && apiKey) {
  for (const row of rows) {
    const actual = await askModel(row.prompt);
    row.actual_intent = actual;
    row.pass = actual === row.expected_intent;
    row.note = row.pass ? "model agreed" : "model disagreed";
    console.log(`${row.id}. ${row.pass ? "PASS" : "FAIL"} expected=${row.expected_intent} actual=${actual}`);
  }
}

if (checkOnly) {
  if (problems.length) throw new Error(problems.join("\n"));
  console.log("Dashboard contract passed for " + rows.length + " prompts");
  process.exit(0);
}
const out = {
  generated_at: new Date().toISOString(),
  model,
  prompts: rows.length,
  contract_ok: problems.length === 0,
  problems,
  ran_model: Boolean(!checkOnly && apiKey),
  results: rows,
};

const root = new URL("../evals/", import.meta.url);
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(new URL("dashboard-results.json", root), JSON.stringify(out, null, 2));

const lines = [
  "# Step 20 dashboard eval",
  "",
  `- Cases: ${rows.length}`,
  `- Contract check: ${out.contract_ok ? "PASS" : "FAIL"}`,
  `- Model run: ${out.ran_model ? "yes" : "no (no ANTHROPIC_API_KEY; manual browser pass is the evidence)"}`,
  "",
  "| # | Prompt | Expected intent | Expected blocks | Contract | Model |",
  "|---|---|---|---|---|---|",
];
for (const row of rows) {
  lines.push(
    `| ${row.id} | ${row.prompt.replace(/\|/g, "/")} | ${row.expected_intent} | ${row.expected_widgets.join(", ")} | ${
      row.contract_ok ? "PASS" : "FAIL"
    } | ${row.pass === null ? "not run" : row.pass ? "PASS" : `FAIL (${row.actual_intent ?? "no answer"})`} |`,
  );
}
if (problems.length) {
  lines.push("", "## Problems", "", ...problems.map((problem) => `- ${problem}`));
}
lines.push(
  "",
  "Each prompt is a realistic request, and the expected blocks match INTENT_PLAN, so the prompt set and the server cannot drift apart without this check failing.",
);
fs.writeFileSync(new URL("dashboard-results.md", root), lines.join("\n"));

console.log(`Contract check: ${out.contract_ok ? "PASS" : "FAIL"} (${rows.length} cases)`);
if (problems.length) {
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}
console.log("Wrote evals/dashboard-results.json and evals/dashboard-results.md");
