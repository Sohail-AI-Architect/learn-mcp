import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { buildDashboard, dashboardText, INTENT_PLAN } from "../src/dashboard.ts";
import { DEMO_ORG_ID, seedTenant } from "../src/seed.ts";
import { withPgClient } from "../src/db.ts";

/**
 * Step 21's dashboard against the real `step-21-test` branch.
 *
 * The dashboard is the one tool where the model picks a whole screen, so these
 * tests prove three things the unit tests cannot: real data composes the planned
 * blocks, two different intents really produce different screens, and a company
 * never sees another company's rows — including after one tenant writes a new
 * order.
 */

const connectionString = process.env.TEST_DATABASE_URL ?? "";
const run = `${Date.now()}${Math.floor(Math.random() * 10000)}`;

function orgId(label: string): string {
  return `org-dash-${run}-${label}`;
}

async function cleanup(client: Client, org: string): Promise<void> {
  await client.query("delete from staging.flat_sales where org_id = $1", [org]);
  await client.query("delete from order_items where org_id = $1", [org]);
  await client.query("delete from orders where org_id = $1", [org]);
  await client.query("delete from products where org_id = $1", [org]);
  await client.query("delete from customers where org_id = $1", [org]);
  await client.query("delete from categories where org_id = $1", [org]);
}

function blockTypes(dashboard: { widgets: Array<{ type: string }> }): string[] {
  return dashboard.widgets.map((widget) => widget.type);
}

test("the demo company's overview uses the planned blocks with real data", async () => {
  await withPgClient(connectionString, async (client) => {
    const dashboard = await buildDashboard(client, DEMO_ORG_ID, { intent: "overview", period: "all" });
    assert.equal(dashboard.cacheScope, "private", "a caller-dependent screen is never shared in a cache");
    assert.equal(dashboard.intent, "overview");
    assert.deepEqual([...new Set(blockTypes(dashboard))], INTENT_PLAN.overview.widgets, "blocks match the published plan");

    const kpi = dashboard.widgets[0];
    assert.equal(kpi.type, "kpi");
    if (kpi.type !== "kpi") return;
    const revenue = kpi.items.find((item) => item.label === "Revenue");
    assert.ok(revenue, "the overview has a revenue KPI");
    assert.match(String(revenue?.value), /^\$\d/);

    const text = dashboardText(dashboard, `${revenue?.label}: ${revenue?.value}`);
    assert.ok(text.includes(dashboard.title));
    assert.ok(text.includes("Revenue"));

    const sum = await client.query<{ total: number }>(
      "select coalesce(sum(quantity * unit_price), 0)::float8 as total from order_items where org_id = $1",
      [DEMO_ORG_ID],
    );
    const kpiTotal = Number(String(revenue?.value ?? "$0").replace(/[^0-9.]/g, ""));
    assert.ok(Math.abs(kpiTotal - Number(sum.rows[0]?.total ?? 0)) < 0.01, "the KPI equals the company's real order total");
  });
});

test("different intents compose visibly different screens", async () => {
  await withPgClient(connectionString, async (client) => {
    const customers = await buildDashboard(client, DEMO_ORG_ID, { intent: "customers" });
    const cities = await buildDashboard(client, DEMO_ORG_ID, { intent: "cities" });
    assert.deepEqual(blockTypes(customers), ["kpi", "table"]);
    assert.deepEqual(blockTypes(cities), ["chart", "table"]);
    assert.notDeepEqual(blockTypes(customers), blockTypes(cities));
  });
});

test("filters narrow the data inside the caller's company", async () => {
  await withPgClient(connectionString, async (client) => {
    const dashboard = await buildDashboard(client, DEMO_ORG_ID, { intent: "orders", status: "pending" });
    const table = dashboard.widgets.find((widget) => widget.type === "table");
    assert.ok(table && table.type === "table");
    if (!table || table.type !== "table") return;
    assert.ok(table.rows.length > 0, "the demo company has pending orders");
    for (const row of table.rows) assert.equal(row.status, "pending", "only pending orders reach the table");
  });
});

test("a new order in company B never changes company A's dashboard", async () => {
  const orgA = orgId("a");
  const orgB = orgId("b");
  await withPgClient(connectionString, async (client) => {
    try {
      await seedTenant(client, orgA);
      await seedTenant(client, orgB);

      const before = await buildDashboard(client, orgA, { intent: "revenue" });
      const beforeKpi = before.widgets[0];
      assert.ok(beforeKpi.type === "kpi");
      if (beforeKpi.type !== "kpi") return;
      const beforeRevenue = beforeKpi.items[0]?.value;

      // B writes an order with a deliberately huge total.
      const customer = await client.query<{ customer_id: string }>(
        "select customer_id from customers where org_id = $1 order by customer_id limit 1",
        [orgB],
      );
      const product = await client.query<{ product_id: string }>(
        "select product_id from products where org_id = $1 order by product_id limit 1",
        [orgB],
      );
      const customerId = customer.rows[0]!.customer_id;
      const productId = product.rows[0]!.product_id;
      await client.query(
        "insert into orders (org_id, order_id, customer_id, ordered_at, status) values ($1,$2,$3, now(), 'paid')",
        [orgB, `SO-B-${run}`, customerId],
      );
      await client.query(
        "insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price) values ($1,$2,1,$3,1000,999.99)",
        [orgB, `SO-B-${run}`, productId],
      );

      const after = await buildDashboard(client, orgA, { intent: "revenue" });
      const afterKpi = after.widgets[0];
      assert.ok(afterKpi.type === "kpi");
      if (afterKpi.type !== "kpi") return;
      assert.equal(afterKpi.items[0]?.value, beforeRevenue, "A's revenue is untouched by B's write");

      const b = await buildDashboard(client, orgB, { intent: "revenue" });
      const bKpi = b.widgets[0];
      assert.ok(bKpi.type === "kpi");
      if (bKpi.type !== "kpi") return;
      assert.notEqual(bKpi.items[0]?.value, beforeRevenue, "B does see its own new order");
    } finally {
      await cleanup(client, orgA);
      await cleanup(client, orgB);
    }
  });
});

test("empty companies get an honest notice, not invented data", async () => {
  const org = orgId("empty");
  await withPgClient(connectionString, async (client) => {
    try {
      const imports = await buildDashboard(client, org, { intent: "imports" });
      assert.deepEqual(blockTypes(imports), ["notice"]);
      const report = await buildDashboard(client, org, { intent: "report" });
      assert.deepEqual(blockTypes(report), ["notice"]);
      const orders = await buildDashboard(client, org, { intent: "orders" });
      const kpi = orders.widgets[0];
      assert.ok(kpi.type === "kpi");
      if (kpi.type !== "kpi") return;
      assert.equal(kpi.items.find((item) => item.label === "Orders")?.value, "0");
    } finally {
      await cleanup(client, org);
    }
  });
});
