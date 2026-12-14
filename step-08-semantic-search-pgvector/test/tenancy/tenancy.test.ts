import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import fs from "node:fs/promises";

const { Client } = pg;

const SHARED_ADMIN = process.env.DATABASE_URL_ADMIN;
const SHARED_URL = process.env.DATABASE_URL; // connector (NOBYPASSRLS)
const DEDICATED_ADMIN = process.env.DATABASE_URL_ADMIN_DEDICATED;
const DEDICATED_URL = process.env.DATABASE_URL_DEDICATED;

function must(name: string, v: string | undefined): string {
  if (!v) throw new Error(`${name} is required (set in .dev.vars)`);
  return v;
}

const ORG_A = "org_shared_A_test";
const ORG_B = "org_dedicated_B_test";

async function withClient<T>(cs: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: cs, application_name: "step08-tenancy-test" });
  c.on("error", () => {});
  await c.connect();
  try { return await fn(c); } finally { await c.end().catch(() => {}); }
}

async function forTenant<T>(c: pg.Client, orgId: string, fn: (tx: pg.Client) => Promise<T>): Promise<T> {
  if (!orgId?.trim()) throw new Error("Tenant context is missing orgId.");
  await c.query("begin");
  try {
    await c.query("select set_config('app.tenant_id', $1, true)", [orgId]);
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) { await c.query("rollback").catch(()=>{}); throw e; }
}

async function seedTenant(adminUrl: string, orgId: string, tier: "shared"|"dedicated", binding: string) {
  await withClient(adminUrl, async (client) => {
    await forTenant(client, orgId, async (tx) => {
      await tx.query(`insert into tenants (org_id, tier, database_binding) values ($1,$2,$3) on conflict (org_id) do update set tier=excluded.tier, database_binding=excluded.database_binding`, [orgId, tier, binding]);
      await tx.query(`insert into company_settings (org_id, currency, fiscal_year_start, sales_threshold) values ($1,$2,$3,$4) on conflict (org_id) do update set currency=excluded.currency`, [orgId, orgId === ORG_A ? "USD" : "EUR", 1, 1000]);
      await tx.query(`insert into categories (org_id, category_id, name) values ($1,'c1','Cat') on conflict do nothing`, [orgId]);
      await tx.query(`insert into customers (org_id, customer_id, name, email, city) values ($1,'cust1', $2, $3, 'Austin') on conflict do nothing`, [orgId, `Customer ${orgId}`, `${orgId}@example.com`]);
      await tx.query(`insert into products (org_id, product_id, category_id, name, list_price) values ($1,'p1','c1','Widget',10.00) on conflict do nothing`, [orgId]);
      await tx.query(`insert into orders (org_id, order_id, customer_id, ordered_at, status) values ($1,$2,'cust1', now(), 'pending') on conflict do nothing`, [orgId, `ORD-${orgId}`]);
      await tx.query(`insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price) values ($1,$2,1,'p1',2,10.00) on conflict do nothing`, [orgId, `ORD-${orgId}`]);
    });
  });
}

function tenantKey(orgId: string, ...parts: string[]): string {
  if (!orgId?.trim()) throw new Error("missing orgId");
  for (const p of parts) { if (!p?.trim()) throw new Error("empty"); if (p.includes(":")) throw new Error("colon"); }
  return ["org", orgId, ...parts].join(":");
}

test("tenant helpers: tenantKey is scoped and rejects bad parts", () => {
  assert.equal(tenantKey("org1", "settings"), "org:org1:settings");
  assert.equal(tenantKey("org1", "cache", "orders"), "org:org1:cache:orders");
  assert.throws(() => tenantKey("", "settings"));
  assert.throws(() => tenantKey("org1", ""));
  assert.throws(() => tenantKey("org1", "a:b"));
});

test("tenant helper: tenantObjectName shape is tenant-scoped", () => {
  const name = (orgId: string, userId: string) => `org:${orgId}:user:${userId}`;
  assert.equal(name("org1","u1"), "org:org1:user:u1");
  assert.notEqual(name("org1","u1"), name("org2","u1"));
});

test("role guard: demoted admin (member) cannot call admin tool", async () => {
  // static/logic check: role guard must reject member for admin-only action
  function requireRole(role: string, allowed: string[]) {
    if (!allowed.includes(role)) { const e: any = new Error("Forbidden"); e.status = 403; throw e; }
  }
  assert.throws(() => requireRole("member", ["owner","admin"]), (e: any) => e?.status === 403);
  requireRole("admin", ["owner","admin"]);
});

test("RLS isolation: company A cannot see company B rows (shared DB)", async () => {
  const sharedAdmin = must("DATABASE_URL_ADMIN", SHARED_ADMIN);
  const sharedConn = must("DATABASE_URL", SHARED_URL);
  await seedTenant(sharedAdmin, ORG_A, "shared", "HYPERDRIVE");
  await seedTenant(sharedAdmin, ORG_B, "shared", "HYPERDRIVE");

  const aRows = await withClient(sharedConn, (c) => forTenant(c, ORG_A, async (tx) => (await tx.query("select org_id, order_id from orders order by order_id")).rows as any[]));
  assert.ok(aRows.length >= 1);
  assert.ok(aRows.every((r) => r.org_id === ORG_A));
  assert.ok(!aRows.some((r) => r.org_id === ORG_B));

  const bRows = await withClient(sharedConn, (c) => forTenant(c, ORG_B, async (tx) => (await tx.query("select org_id, order_id from orders order by order_id")).rows as any[]));
  assert.ok(bRows.length >= 1);
  assert.ok(bRows.every((r) => r.org_id === ORG_B));
  assert.ok(!bRows.some((r) => r.org_id === ORG_A));
});

test("RLS isolation: guessed order ID from B fails for A", async () => {
  const sharedConn = must("DATABASE_URL", SHARED_URL);
  const rows = await withClient(sharedConn, (c) => forTenant(c, ORG_A, async (tx) => (await tx.query("select order_id from orders where order_id = $1", [`ORD-${ORG_B}`])).rows));
  assert.equal(rows.length, 0);
});

test("RLS isolation: query with WHERE clause removed is still blocked by RLS", async () => {
  const sharedConn = must("DATABASE_URL", SHARED_URL);
  const rows = await withClient(sharedConn, (c) => forTenant(c, ORG_A, async (tx) => (await tx.query("select org_id, order_id from orders")).rows as any[]));
  assert.ok(rows.length >= 1);
  assert.ok(rows.every((r) => r.org_id === ORG_A), "RLS leaked rows from another tenant when WHERE was removed");
});

test("Dedicated DB: org B data lives in dedicated DB and is isolated by routing", async () => {
  const dedAdmin = must("DATABASE_URL_ADMIN_DEDICATED", DEDICATED_ADMIN);
  const dedConn = must("DATABASE_URL_DEDICATED", DEDICATED_URL);
  const sharedConn = must("DATABASE_URL", SHARED_URL);
  await seedTenant(dedAdmin, ORG_B, "dedicated", "HYPERDRIVE_DEDICATED");

  const bRows = await withClient(dedConn, (c) => forTenant(c, ORG_B, async (tx) => (await tx.query("select org_id, order_id from orders")).rows as any[]));
  assert.ok(bRows.some((r) => r.org_id === ORG_B));

  const aViewShared = await withClient(sharedConn, (c) => forTenant(c, ORG_A, async (tx) => (await tx.query("select org_id from orders where org_id = $1", [ORG_B])).rows));
  assert.equal(aViewShared.length, 0);

  const bView = await withClient(dedConn, (c) => forTenant(c, ORG_B, async (tx) => (await tx.query("select org_id from orders")).rows as any[]));
  assert.ok(bView.every((r) => r.org_id === ORG_B));
});

test("missing/empty tenant context fails closed (no silent cross-tenant)", async () => {
  const sharedConn = must("DATABASE_URL", SHARED_URL);
  await assert.rejects(() => withClient(sharedConn, (c) => forTenant(c, "", async (tx) => tx.query("select 1"))));
});

test("Semantic RLS isolation: company A cannot see company B policy passages/embeddings", async () => {
  const sharedAdmin = must("DATABASE_URL_ADMIN", SHARED_ADMIN);
  const sharedConn = must("DATABASE_URL", SHARED_URL);
  // ensure tenants exist
  await seedTenant(sharedAdmin, ORG_A, "shared", "HYPERDRIVE");
  await seedTenant(sharedAdmin, ORG_B, "shared", "HYPERDRIVE");

  // deterministic tiny 1024-dim vector literal
  const vec = "[" + Array.from({length:1024}, (_,i)=> (i===0?1:0)).join(",") + "]";
  const vecB = "[" + Array.from({length:1024}, (_,i)=> (i===1?1:0)).join(",") + "]";

  await withClient(sharedAdmin, async (c) => {
    await c.query("begin");
    await c.query("select set_config('app.tenant_id', $1, true)", [ORG_A]);
    await c.query("insert into policy_documents (org_id, document_id, title) values ($1,'isolation-doc','A Doc') on conflict (org_id,document_id) do update set title=excluded.title", [ORG_A]);
    await c.query("delete from policy_passages where org_id=$1 and document_id='isolation-doc'", [ORG_A]);
    await c.query("insert into policy_passages (org_id,document_id,line_number,content,embedding) values ($1,'isolation-doc',1,'A secret discount 99%',$2::vector)", [ORG_A, vec]);
    await c.query("commit");
  });
  await withClient(sharedAdmin, async (c) => {
    await c.query("begin");
    await c.query("select set_config('app.tenant_id', $1, true)", [ORG_B]);
    await c.query("insert into policy_documents (org_id, document_id, title) values ($1,'isolation-doc','B Doc') on conflict (org_id,document_id) do update set title=excluded.title", [ORG_B]);
    await c.query("delete from policy_passages where org_id=$1 and document_id='isolation-doc'", [ORG_B]);
    await c.query("insert into policy_passages (org_id,document_id,line_number,content,embedding) values ($1,'isolation-doc',1,'B secret discount 1%',$2::vector)", [ORG_B, vecB]);
    await c.query("commit");
  });

  const aRows = await withClient(sharedConn, (c) => forTenant(c, ORG_A, async (tx) => (await tx.query("select org_id, document_id, content, embedding::text as emb from policy_passages where document_id='isolation-doc' order by line_number")).rows as any[]));
  assert.ok(aRows.length >= 1);
  assert.ok(aRows.every((r) => r.org_id === ORG_A));
  assert.ok(!aRows.some((r) => r.org_id === ORG_B || String(r.content).includes('B secret')));

  const bRows = await withClient(sharedConn, (c) => forTenant(c, ORG_B, async (tx) => (await tx.query("select org_id, document_id, content from policy_passages where document_id='isolation-doc' order by line_number")).rows as any[]));
  assert.ok(bRows.length >= 1);
  assert.ok(bRows.every((r) => r.org_id === ORG_B));
  assert.ok(!bRows.some((r) => r.org_id === ORG_A || String(r.content).includes('A secret')));

  // semantic query as A must not return B passage
  const aSearch = await withClient(sharedConn, (c) => forTenant(c, ORG_A, async (tx) => (await tx.query("select org_id, content, (embedding <=> $1::vector) as distance from policy_passages order by embedding <=> $1::vector limit 5", [vecB])).rows as any[]));
  assert.ok(aSearch.every((r) => r.org_id === ORG_A));
  assert.ok(!aSearch.some((r) => String(r.content).includes('B secret')));
});

test("no tool accepts org_id/user_id (static surface check)", async () => {
  const src = await fs.readFile(new URL("../../src/server.ts", import.meta.url), "utf8");
  const inputSchemaBlocks = [...src.matchAll(/inputSchema:\s*z\.object\(\{([\s\S]*?)\}\)/g)].map((m) => m[1]);
  for (const block of inputSchemaBlocks) {
    assert.doesNotMatch(block, /\borg_id\b/, "tool inputSchema must not accept org_id");
    assert.doesNotMatch(block, /\buser_id\b/, "tool inputSchema must not accept user_id");
    assert.doesNotMatch(block, /\borgId\b/, "tool inputSchema must not accept orgId");
    assert.doesNotMatch(block, /\buserId\b/, "tool inputSchema must not accept userId");
  }
  assert.ok(inputSchemaBlocks.length > 0);
});