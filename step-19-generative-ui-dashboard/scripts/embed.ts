import { Client } from "pg";

/**
 * Embeds policy passages and product descriptions into Neon.
 *
 * Runs on your machine (Node), not in the Worker. Calls Workers AI REST API
 * using WORKERS_AI_API_TOKEN from a gitignored file (.dev.vars) — NOT
 * CLOUDFLARE_API_TOKEN (cf uses that for deploys).
 *
 * Usage:
 *   node --env-file=.dev.vars scripts/embed.ts
 *
 * Env:
 *   WORKERS_AI_API_TOKEN  (required for real embeddings)
 *   WORKERS_AI_ACCOUNT_ID (required for real embeddings)
 *   EMBEDDING_MODE=test   (optional: deterministic local embedder, no network)
 *   DATABASE_URL_ADMIN / PROD_DATABASE_URL_ADMIN (shared DB owner URLs)
 *   DATABASE_URL_ADMIN_DEDICATED / PROD_DATABASE_URL_ADMIN_DEDICATED (dedicated DB owner URLs)
 */

const MODEL = "@cf/baai/bge-m3";
const DIMS = 1024;

type PolicyDoc = { documentId: string; title: string; rules: string[] };

const ACME_POLICIES: PolicyDoc[] = [
  {
    documentId: "discounts",
    title: "Discount Policy",
    rules: [
      "Discounts up to 10% may be approved by any sales representative for existing customers.",
      "Discounts above 10% and up to 20% require manager approval before the order is confirmed.",
      "Discounts above 20% are not allowed for new customers under any circumstance.",
      "Seasonal promotions may offer up to 15% off list price without manager approval when the promotion is active.",
    ],
  },
  {
    documentId: "returns",
    title: "Returns Policy",
    rules: [
      "Unopened items may be returned within 30 days of delivery for a full refund.",
      "Opened items may be returned within 14 days only if defective and must include proof of defect.",
      "Custom or special-order items are non-returnable unless damaged on arrival.",
      "Refunds are issued to the original payment method within 5 business days after inspection.",
    ],
  },
  {
    documentId: "credit-terms",
    title: "Credit Terms",
    rules: [
      "Standard payment terms are Net 30 days from the invoice date.",
      "New customers start on prepaid or Net 15 terms until credit is approved.",
      "Late invoices over 30 days past due pause new shipments until the balance is cleared.",
      "Credit limit increases require finance manager approval and a 12-month payment history.",
    ],
  },
];

const ENTERPRISE_POLICIES: PolicyDoc[] = [
  {
    documentId: "discounts",
    title: "Discount Policy",
    rules: [
      "Discounts up to 5% may be approved by any sales representative for existing customers.",
      "Discounts above 5% and up to 10% require manager approval before the order is confirmed.",
      "Discounts above 10% are not allowed for new customers under any circumstance.",
      "Seasonal promotions may offer up to 8% off list price without manager approval when the promotion is active.",
    ],
  },
  {
    documentId: "returns",
    title: "Returns Policy",
    rules: [
      "Unopened items may be returned within 30 days of delivery for a full refund.",
      "Opened items may be returned within 7 days only if defective and must include proof of defect.",
      "Custom or special-order items are non-returnable unless damaged on arrival.",
      "Refunds are issued to the original payment method within 10 business days after inspection.",
    ],
  },
  {
    documentId: "credit-terms",
    title: "Credit Terms",
    rules: [
      "Standard payment terms are Net 30 days from the invoice date.",
      "New customers start on prepaid terms until credit is approved by finance.",
      "Late invoices over 15 days past due pause new shipments until the balance is cleared.",
      "Credit limit increases require finance director approval and a 24-month payment history.",
    ],
  },
];

const PRODUCT_DESCRIPTIONS: Record<string, string> = {
  "prod-001": "Insulated cold storage container for keeping vaccines and temperature-sensitive medicines cold during transport.",
  "prod-002": "Heavy-duty warehouse shelving unit for storing boxes and inventory in bulk.",
  "prod-003": "Digital barcode scanner for fast checkout and inventory counting.",
  "prod-004": "Thermal shipping box for chilled food and perishable goods.",
  "prod-005": "Office desk chair with adjustable height and lumbar support.",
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

async function embedReal(texts: string[]): Promise<number[][]> {
  const token = process.env.WORKERS_AI_API_TOKEN;
  const account = process.env.WORKERS_AI_ACCOUNT_ID;
  if (!token || !account) throw new Error("WORKERS_AI_API_TOKEN and WORKERS_AI_ACCOUNT_ID are required (or set EMBEDDING_MODE=test).");
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${MODEL}`, {
    method: "POST",
    headers: { "authorization": `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ text: texts }),
  });
  const body = await res.json() as any;
  if (!res.ok || !body?.success) throw new Error(`Workers AI error: ${res.status}`);
  const data = body.result?.data;
  if (!Array.isArray(data)) throw new Error("Workers AI returned no data array");
  for (const v of data) { if (!Array.isArray(v) || v.length !== DIMS) throw new Error(`Expected ${DIMS} dims, got ${Array.isArray(v)?v.length:typeof v}`); }
  return data as number[][];
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  if (process.env.EMBEDDING_MODE === "test") return texts.map(testEmbed);
  return embedReal(texts);
}
function toVec(v: number[]): string { return `[${v.join(",")}]`; }

async function withClient<T>(cs: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: cs }); await c.connect();
  try { return await fn(c); } finally { await c.end().catch(() => {}); }
}

async function embedPoliciesForOrg(cs: string, orgId: string, docs: PolicyDoc[]) {
  await withClient(cs, async (c) => {
    await c.query("begin");
    try {
      await c.query("select set_config('app.tenant_id', $1, true)", [orgId]);
      // ensure tenant row exists for routing
      await c.query(`insert into tenants (org_id, tier, database_binding) values ($1,'shared','HYPERDRIVE') on conflict (org_id) do nothing`, [orgId]).catch(()=>{});
      for (const doc of docs) {
        await c.query(`insert into policy_documents (org_id, document_id, title) values ($1,$2,$3)
          on conflict (org_id, document_id) do update set title=excluded.title, updated_at=now()`, [orgId, doc.documentId, doc.title]);
        await c.query(`delete from policy_passages where org_id=$1 and document_id=$2`, [orgId, doc.documentId]);
        const vectors = await embedTexts(doc.rules);
        for (let i = 0; i < doc.rules.length; i++) {
          const line = i + 1;
          await c.query(`insert into policy_passages (org_id, document_id, line_number, content, embedding)
            values ($1,$2,$3,$4,$5::vector)`, [orgId, doc.documentId, line, doc.rules[i], toVec(vectors[i])]);
        }
        console.log(`  ${orgId} ${doc.documentId}: ${doc.rules.length} passages`);
      }
      await c.query("commit");
    } catch (e) { await c.query("rollback").catch(()=>{}); throw e; }
  });
}

async function embedProductsForOrg(cs: string, orgId: string) {
  await withClient(cs, async (c) => {
    await c.query("begin");
    try {
      await c.query("select set_config('app.tenant_id', $1, true)", [orgId]);
      const rows = (await c.query(`select product_id, name from products where org_id=$1 order by product_id`, [orgId])).rows as {product_id:string; name:string}[];
      for (const r of rows) {
        const desc = PRODUCT_DESCRIPTIONS[r.product_id] ?? `${r.name}. General warehouse product.`;
        const [vec] = await embedTexts([desc]);
        await c.query(`update products set description=$1, description_embedding=$2::vector where org_id=$3 and product_id=$4`, [desc, toVec(vec), orgId, r.product_id]);
      }
      console.log(`  ${orgId} products: ${rows.length} embedded`);
      await c.query("commit");
    } catch (e) { await c.query("rollback").catch(()=>{}); throw e; }
  });
}

async function main() {
  const sharedDev = process.env.DATABASE_URL_ADMIN;
  const sharedProd = process.argv.includes("--production") ? process.env.PROD_DATABASE_URL_ADMIN : undefined;
  const dedDev = process.env.DATABASE_URL_ADMIN_DEDICATED;
  const dedProd = process.argv.includes("--production") ? process.env.PROD_DATABASE_URL_ADMIN_DEDICATED : undefined;
  const sharedTest = process.env.TEST_DATABASE_URL;
  const dedTest = process.env.TEST_DATABASE_URL_DEDICATED;
  const targets: Array<{label:string; cs?:string; orgId:string; policies:PolicyDoc[]}> = [
    { label: "dev-shared Acme", cs: sharedDev, orgId: "org_acme_shared", policies: ACME_POLICIES },
    { label: "dev-dedicated Enterprise", cs: dedDev, orgId: "org_enterprise_dedicated", policies: ENTERPRISE_POLICIES },
    { label: "test-shared Acme", cs: sharedTest, orgId: "org_acme_shared", policies: ACME_POLICIES },
    { label: "test-dedicated Enterprise", cs: dedTest, orgId: "org_enterprise_dedicated", policies: ENTERPRISE_POLICIES },
    { label: "prod-shared Acme", cs: sharedProd, orgId: "org_acme_shared", policies: ACME_POLICIES },
    { label: "prod-dedicated Enterprise", cs: dedProd, orgId: "org_enterprise_dedicated", policies: ENTERPRISE_POLICIES },
  ];

  for (const t of targets) {
    if (!t.cs) { console.log(`SKIP ${t.label} (missing connection string)`); continue; }
    console.log(`==> ${t.label}`);
    await embedPoliciesForOrg(t.cs, t.orgId, t.policies);
    await embedProductsForOrg(t.cs, t.orgId);
  }
  console.log("Done.");
}

main().catch((e) => { console.error(e); process.exit(1); });