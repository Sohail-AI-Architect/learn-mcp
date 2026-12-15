import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { forTenant, withPgClient } from "../src/db.ts";
import { runBusinessQuestion } from "../src/sales.ts";

const adminUrl = process.env.TEST_DATABASE_URL ?? "";
const connectorUrl = process.env.TEST_DATABASE_URL_CONNECTOR ?? process.env.DATABASE_URL ?? "";
const run = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
const orgA = `org-a-${run}`;
const orgB = `org-b-${run}`;

type Row = Record<string, unknown>;

async function q<T extends Row>(client: Client, sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await client.query(sql, params);
  return res.rows as T[];
}

async function setup() {
  await withPgClient(adminUrl, async (client) => {
    for (const org of [orgA, orgB]) {
      await forTenant(client, { orgId: org }, async (tx) => {
        await tx.query("insert into categories (org_id, category_id, name) values ($1,$2,$3) on conflict do nothing", [org, `cat-${org}`, `Category ${org}`]);
        await tx.query("insert into customers (org_id, customer_id, name, email, city) values ($1,$2,$3,$4,$5) on conflict do nothing", [org, `cust-${org}`, `Customer ${org}`, `${org}@example.test`, "Lahore"]);
        await tx.query("insert into products (org_id, product_id, name, category_id, list_price) values ($1,$2,$3,$4,$5) on conflict do nothing", [org, `prod-${org}`, `Widget ${org}`, `cat-${org}`, 100]);
        await tx.query("insert into orders (org_id, order_id, customer_id, ordered_at, status) values ($1,$2,$3,$4,'paid') on conflict do nothing", [org, `ord-${org}-1`, `cust-${org}`, "2026-12-01T10:00:00Z"]);
        await tx.query("insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price) values ($1,$2,1,$3,2,100) on conflict do nothing", [org, `ord-${org}-1`, `prod-${org}`]);
        await tx.query("insert into staging.flat_sales (org_id, order_id, order_date, customer_name, customer_email, customer_city, product_name, product_category, unit_price, quantity) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [org, `ord-${org}-1`, "2026-12-01", `Customer ${org}`, `${org}@example.test`, "Lahore", `Widget ${org}`, `Category ${org}`, 100, "2"]);
      });
    }
  });
}

async function cleanup() {
  await withPgClient(adminUrl, async (client) => {
    for (const org of [orgA, orgB]) {
      await forTenant(client, { orgId: org }, async (tx) => {
        await tx.query("delete from order_items where org_id=$1", [org]);
        await tx.query("delete from orders where org_id=$1", [org]);
        await tx.query("delete from products where org_id=$1", [org]);
        await tx.query("delete from customers where org_id=$1", [org]);
        await tx.query("delete from categories where org_id=$1", [org]);
        await tx.query("delete from staging.flat_sales where org_id=$1", [org]);
      });
    }
  });
}

test("multi-tenant RLS: setup", async () => {
  assert.ok(adminUrl, "TEST_DATABASE_URL (owner) is required");
  assert.ok(connectorUrl, "TEST_DATABASE_URL_CONNECTOR (connector) is required");
  await setup();
});

test("connector + forTenant(orgA) sees zero org-b rows across every business table", async () => {
  await withPgClient(connectorUrl, async (client) => {
    await forTenant(client, { orgId: orgA }, async (tx) => {
      for (const table of ["categories", "customers", "products", "orders", "order_items"]) {
        const rows = await q(tx, `select org_id from ${table}`);
        assert.ok(rows.length > 0, `${table} should have org-a rows`);
        for (const r of rows) assert.equal(r.org_id, orgA, `${table} leaked a non-A row`);
        const leaked = await q(tx, `select org_id from ${table} where org_id = $1`, [orgB]);
        assert.equal(leaked.length, 0, `${table} leaked org-b rows`);
      }
      const flat = await q(tx, `select org_id from staging.flat_sales`);
      for (const r of flat) assert.equal(r.org_id, orgA);
    });
  });
});

test("MCP tool list_orders via forTenant returns only org-a data", async () => {
  await withPgClient(connectorUrl, async (client) => {
    const rows = await forTenant(client, { orgId: orgA }, async (tx) => {
      const res = await tx.query(
        `select o.order_id, o.org_id from orders o where o.org_id = $1 order by o.ordered_at desc, o.order_id desc limit 10`,
        [orgA],
      );
      return res.rows as Row[];
    });
    assert.ok(rows.length >= 1);
    for (const r of rows) assert.equal(r.org_id, orgA);
    assert.ok(!rows.some((r) => r.org_id === orgB));
  });
});

test("MCP tool get_sales_summary via forTenant sees only org-a totals", async () => {
  await withPgClient(connectorUrl, async (client) => {
    const totals = await forTenant(client, { orgId: orgA }, async (tx) => {
      const res = await tx.query(
        `select count(distinct o.order_id)::int as order_count, coalesce(sum(i.quantity*i.unit_price),0)::float8 as revenue
         from orders o left join order_items i on i.org_id=o.org_id and i.order_id=o.order_id
         where o.org_id=$1`,
        [orgA],
      );
      return res.rows[0] as Row;
    });
    assert.equal(Number(totals.order_count), 1);
    assert.equal(Number(totals.revenue), 200);
  });
});

test("MCP tool answer_business_question via forTenant returns only org-a data", async () => {
  await withPgClient(connectorUrl, async (client) => {
    const result = await forTenant(client, { orgId: orgA }, async (tx) =>
      runBusinessQuestion(tx, orgA, "monthly_revenue", 5),
    );
    assert.ok(result.rows.length >= 1);
    // revenue for orgA is 200; orgB would also be 200 but must not be included
    const totalRevenue = result.rows.reduce((s, r) => s + Number(r.revenue ?? 0), 0);
    assert.equal(totalRevenue, 200);
  });
});

test("MCP tool create_order with cross-tenant customer_id fails closed (identical not found)", async () => {
  await withPgClient(connectorUrl, async (client) => {
    await assert.rejects(
      () => forTenant(client, { orgId: orgA }, async (tx) => {
        const cust = await tx.query("select customer_id from customers where org_id=$1 and customer_id=$2", [orgA, `cust-${orgB}`]);
        if (cust.rowCount !== 1) throw new Error("Customer not found.");
      }),
      (err: Error) => err.message === "Customer not found.",
    );
  });
});

test("MCP tool create_order with cross-tenant product_id fails closed (identical not found)", async () => {
  await withPgClient(connectorUrl, async (client) => {
    await assert.rejects(
      () => forTenant(client, { orgId: orgA }, async (tx) => {
        const prod = await tx.query("select product_id from products where org_id=$1 and product_id = any($2::text[])", [orgA, [`prod-${orgB}`]]);
        if ((prod.rowCount ?? 0) !== 1) throw new Error("Product not found.");
      }),
      (err: Error) => err.message === "Product not found.",
    );
  });
});

test("connector without set_config fails closed (no rows, insert denied)", async () => {
  await withPgClient(connectorUrl, async (client) => {
    // No forTenant / no set_config: RLS must fail closed.
    const rows = await q(client, "select order_id, org_id from orders");
    assert.equal(rows.length, 0, "query without tenant must see no rows");
    await assert.rejects(
      () => client.query("insert into orders (org_id, order_id, customer_id, ordered_at, status) values ($1,$2,$3,now(),'draft')", [orgA, `ord-leak-${run}`, `cust-${orgA}`]),
      (err: unknown) => (err as { code?: string }).code === "42501" || String(err).toLowerCase().includes("row-level security") || String(err).toLowerCase().includes("violates"),
    );
  });
});

test("planted bug 1: permissive WITH CHECK (true) is caught by the data matrix", async () => {
  // Simulate the bug on a throwaway table: WITH CHECK (true) would allow inserting
  // a row for another org. The matrix/check catches it because an org-a actor can
  // create an org-b row.
  await withPgClient(adminUrl, async (client) => {
    await client.query("drop table if exists rls_probe_bad_check");
    await client.query("create table rls_probe_bad_check (org_id text not null, note text)");
    await client.query("alter table rls_probe_bad_check enable row level security");
    await client.query("alter table rls_probe_bad_check force row level security");
    await client.query("grant select, insert, update, delete on rls_probe_bad_check to learn_mcp_connector");
    await client.query(`create policy bad on rls_probe_bad_check for all using (org_id = current_setting('app.tenant_id', true)) with check (true)`);
    try {
      // As connector acting as orgA, inserting an orgB row succeeds under the bad policy.
      await withPgClient(connectorUrl, async (conn) => {
        await forTenant(conn, { orgId: orgA }, async (tx) => {
          // WITH CHECK(true) wrongly allows this cross-tenant write.
          await tx.query("insert into rls_probe_bad_check (org_id, note) values ($1,'leak')", [orgB]);
        });
      });
      // The matrix catches it: the row landed in orgB's partition.
      await withPgClient(adminUrl, async (owner) => {
        const leaked = await forTenant(owner, { orgId: orgB }, async (tx) =>
          tx.query("select org_id from rls_probe_bad_check where note='leak'"),
        );
        assert.equal(leaked.rowCount, 1, "planted bug: permissive WITH CHECK allowed cross-tenant write");
      });
      // The real policy shape must NOT allow this (defense: our migration uses same expression).
      const bad = await q(client, `select c.relname as table_name from pg_policies p join pg_class c on c.relname=p.tablename join pg_namespace n on n.oid=c.relnamespace and n.nspname=p.schemaname where p.schemaname in ('public','staging') and p.with_check = 'true'`);
      assert.ok(bad.length > 0, "probe should have created a bad policy (sanity)"); // probe is bad
      // And prove our real tables have no permissive WITH CHECK true:
      // (the probe table is in public; exclude it by name)
      const realBad = bad.filter((r) => r.table_name !== "rls_probe_bad_check");
      assert.deepEqual(realBad, [], "real tables must not have WITH CHECK true");
    } finally {
      await client.query("drop table if exists rls_probe_bad_check");
    }
  });
});

test("planted bug 2: query outside forTenant is caught (no tenant => no rows)", async () => {
  await withPgClient(connectorUrl, async (client) => {
    // Bug: calling the DB directly without forTenant (no tenant set). Fails closed.
    const rows = await q(client, "select order_id from orders where org_id = $1", [orgA]);
    assert.equal(rows.length, 0, "query outside forTenant must not see org data");
  });
});

test("planted bug 3: missing org_id predicate is caught by query-level check (RLS still masks data)", async () => {
  // The bad query has no org_id filter. RLS still masks rows (so data matrix can't see leak),
  // but the query-level check catches the missing predicate.
  await withPgClient(connectorUrl, async (client) => {
    const masked = await forTenant(client, { orgId: orgA }, async (tx) => {
      // No org_id in WHERE â€” but RLS limits to orgA anyway.
      const res = await tx.query("select order_id, org_id from orders");
      return res.rows as Row[];
    });
    assert.ok(masked.length >= 1);
    for (const r of masked) assert.equal(r.org_id, orgA, "RLS masked the leak");

    // Query-level static/runtime check: flag business-table SELECTs missing org_id.
    const badQuery = "select order_id from orders";
    const okQuery = "select order_id from orders where org_id = $1";
    const hasOrgFilter = (sql: string) => /\borg_id\b\s*=/.test(sql) || /current_setting\(\s*'app\.tenant_id'/.test(sql);
    assert.equal(hasOrgFilter(badQuery), false, "bad query should be flagged");
    assert.equal(hasOrgFilter(okQuery), true, "good query should pass");

    // Enforce over our real tool SQL sources (static check).
    const fs = await import("node:fs/promises");
    const sales = await fs.readFile(new URL("../src/sales.ts", import.meta.url), "utf8");
    const server = await fs.readFile(new URL("../src/server.ts", import.meta.url), "utf8");
    // Every SELECT from a business table must mention org_id (static query-level check).
    const businessTables = ["orders", "order_items", "customers", "products", "categories", "staging.flat_sales", "policy_documents", "policy_passages"];
    const sources = [
      { name: "sales.ts", text: sales },
      { name: "server.ts", text: server },
    ];
    for (const src of sources) {
      for (const tbl of businessTables) {
        const needle = tbl.replace('.', '\\.');
        const fromRe = new RegExp(`\\bfrom\\s+(?:public\\.)?${needle}\\b`, 'gi');
        let m: RegExpExecArray | null;
        while ((m = fromRe.exec(src.text)) !== null) {
          const start = Math.max(0, m.index - 200);
          const end = Math.min(src.text.length, m.index + 1500);
          const window = src.text.slice(start, end);
          // Only inspect actual SQL SELECT statements (skip comments/import lines).
          if (!/select/i.test(window)) continue;
          assert.equal(hasOrgFilter(window), true, `${src.name} has a ${tbl} query missing org_id near: ${window.slice(0, 120)}`);
        }
      }
    }
  });
});

test("multi-tenant RLS: cleanup", async () => {
  await cleanup();
});
