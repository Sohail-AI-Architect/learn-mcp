import fs from "node:fs/promises";
import { Client } from "pg";

const MODEL = "@cf/baai/bge-m3";
const DIMS = 1024;
const DEFAULT_THRESHOLD = 0.60; // cosine distance; abstain when best distance > threshold

type EvalCase = {
  id: string; orgId: string; question: string;
  expected: { documentId: string; lineNumber: number } | null;
  shouldAbstain: boolean;
};

function testEmbed(text: string): number[] {
  const out = new Array<number>(DIMS).fill(0);
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  const tokens = normalized.match(/[a-z0-9%.-]+/g) ?? [];
  const add = (tok: string, weight: number) => {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) { h ^= tok.charCodeAt(i); h = Math.imul(h, 16777619); }
    const idx = (h >>> 0) % DIMS;
    const sign = ((h >>> 1) & 1) === 0 ? 1 : -1;
    out[idx] += sign * weight;
  };
  for (const t of tokens) add(t, 1);
  for (let i = 0; i < tokens.length - 1; i++) add(tokens[i] + "_" + tokens[i + 1], 0.5);
  let norm = 0; for (const v of out) norm += v * v; norm = Math.sqrt(norm) || 1;
  return out.map((v) => Number((v / norm).toFixed(8)));
}
function toVec(v: number[]): string { return `[${v.join(",")}]`; }

async function embed(text: string): Promise<number[]> {
  if (process.env.EMBEDDING_MODE === "test" || !process.env.WORKERS_AI_API_TOKEN) return testEmbed(text);
  const token = process.env.WORKERS_AI_API_TOKEN;
  const account = process.env.WORKERS_AI_ACCOUNT_ID;
  if (!account) throw new Error("WORKERS_AI_ACCOUNT_ID required for real embeddings");
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${MODEL}`, {
    method: "POST", signal: AbortSignal.timeout(30000), redirect: "error", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ text: [text] }),
  });
  const body = await res.json() as any;
  if (!res.ok || !body?.success) throw new Error(`Workers AI error: ${JSON.stringify(body).slice(0,300)}`);
  const v = body.result?.data?.[0];
  if (!Array.isArray(v) || v.length !== DIMS) throw new Error(`bad dims`);
  return v;
}

function dbForOrg(orgId: string): string {
  const isDedicated = orgId.includes("enterprise") || orgId.includes("dedicated");
  const key = isDedicated
    ? (process.env.TEST_DATABASE_URL_CONNECTOR_DEDICATED || process.env.TEST_DATABASE_URL_DEDICATED || process.env.DATABASE_URL_ADMIN_DEDICATED)
    : (process.env.TEST_DATABASE_URL_CONNECTOR || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL_ADMIN);
  if (!key) throw new Error(`No DB URL configured for org ${orgId}`);
  return key;
}

async function main() {
  const threshold = Number(process.env.SEARCH_ABSTAIN_DISTANCE ?? DEFAULT_THRESHOLD);
  const cases = JSON.parse(await fs.readFile(new URL("../evals/retrieval.json", import.meta.url), "utf8")) as EvalCase[];
  let foundInTop3 = 0;
  let answerable = 0;
  let abstainCorrect = 0;
  let abstainTotal = 0;
  const failures: string[] = [];

  for (const c of cases) {
    const vec = await embed(c.question);
    const cs = dbForOrg(c.orgId);
    const client = new Client({ connectionString: cs });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.tenant_id', $1, true)", [c.orgId]);
      const r = await client.query(
        `select document_id, line_number, content, (embedding <=> $1::vector) as distance
           from policy_passages order by embedding <=> $1::vector limit 3`,
        [toVec(vec)]
      );
      await client.query("commit");
      const rows = r.rows as Array<{document_id:string; line_number:number; distance:number; content:string}>;
      const bestDistance = rows.length ? Number(rows[0].distance) : Infinity;
      const abstained = rows.length === 0 || bestDistance > threshold;

      if (c.shouldAbstain) {
        abstainTotal++;
        if (abstained) { abstainCorrect++; console.log(`OK   ABSTAIN ${c.id}`); }
        else { failures.push(`ABSTAIN-FAIL ${c.id}: got ${rows[0].document_id}#${rows[0].line_number} dist=${bestDistance.toFixed(4)}`); console.log(`FAIL ABSTAIN ${c.id} -> ${rows[0].document_id}#${rows[0].line_number} dist=${bestDistance.toFixed(4)}`); }
      } else {
        answerable++;
        const hit = rows.find((row) => row.document_id === c.expected!.documentId && Number(row.line_number) === c.expected!.lineNumber);
        if (hit) { foundInTop3++; console.log(`OK   FOUND ${c.id} -> ${hit.document_id}#${hit.line_number}`); }
        else { failures.push(`MISS ${c.id}: expected ${c.expected!.documentId}#${c.expected!.lineNumber}, got ${rows.map(x=>`${x.document_id}#${x.line_number}:${Number(x.distance).toFixed(3)}`).join(', ')}`); console.log(`FAIL FOUND ${c.id}`); }
      }
    } finally { await client.end().catch(()=>{}); }
  }

  const summary = { foundInTop3: `${foundInTop3}/${answerable}`, abstentions: `${abstainCorrect}/${abstainTotal}`, threshold, mode: process.env.EMBEDDING_MODE === 'test' || !process.env.WORKERS_AI_API_TOKEN ? 'test' : 'real' };
  console.log("\nSUMMARY " + JSON.stringify(summary));
  if (foundInTop3 !== answerable || abstainCorrect !== abstainTotal) {
    console.error("FAILURES:\n" + failures.join("\n"));
    process.exit(1);
  }
}
main().catch((e)=>{ console.error(e); process.exit(1); });