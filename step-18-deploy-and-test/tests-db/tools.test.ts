import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { BUSINESS_QUESTIONS, compareDesigns, runBusinessQuestion } from "../src/sales.ts";
import { describeSchema } from "../src/schema.ts";
import { DEMO_ORG_ID, countRows, ensureSeed, seedTenant } from "../src/seed.ts";
import { withPgClient } from "../src/db.ts";

/**
 * The three read-only tools, tested against the real `step-18-test` branch:
 * the schema description, all ten business questions, and the flat-vs-normalized
 * comparison. Each test uses its own throwaway company, so tenants can never
 * see each other's rows and the demo data is left alone.
 */

const connectionString = process.env.TEST_DATABASE_URL ?? "";
const run = `${Date.now()}${Math.floor(Math.random() * 10000)}`;

function orgId(label: string): string {
  return `org-tools-${run}-${label}`;
}

async function cleanup(client: Client, org: string): Promise<void> {
  await client.query("delete from staging.flat_sales where org_id = $1", [org]);
  await client.query("delete from order_items where org_id = $1", [org]);
  await client.query("delete from orders where org_id = $1", [org]);
  await client.query("delete from products where org_id = $1", [org]);
  await client.query("delete from customers where org_id = $1", [org]);
  await client.query("delete from categories where org_id = $1", [org]);
}

test("describe_schema reports key design facts and no sample rows", async () => {
  const tables = await withPgClient(connectionString, (client) => describeSchema(client));
  const names = tables.map((table) => table.name).sort();
  assert.deepEqual(names, ["categories", "customers", "order_items", "orders", "products"]);

  for (const table of tables) {
    assert.ok(table.primaryKey.includes("org_id"), `${table.name}: the tenant is part of the primary key`);
    assert.ok(table.columns.some((column) => column.name === "org_id"), `${table.name}: org_id is a column`);
    const orgColumn = table.columns.find((column) => column.name === "org_id");
    assert.equal(orgColumn?.nullable, false, `${table.name}: org_id is NOT NULL`);
  }

  const products = tables.find((table) => table.name === "products");
  assert.ok(products?.columns.some((column) => column.name === "category_id"), "products points at a category");
  assert.ok(!products?.columns.some((column) => column.name === "category"), "the category name is not repeated");
  assert.ok(products?.foreignKeys.some((fk) => fk.references === "categories" && fk.columns.includes("org_id")));

  const orders = tables.find((table) => table.name === "orders");
  assert.ok(orders?.columns.some((column) => column.name === "status"), "the order status lives on the order");
  assert.ok(orders?.checks.some((name) => name.includes("status")), "the status list is a check constraint");

  const items = tables.find((table) => table.name === "order_items");
  const lineColumns = items?.columns.map((column) => column.name).sort();
  assert.deepEqual(lineColumns, ["line_no", "order_id", "org_id", "product_id", "quantity", "unit_price"]);
  assert.ok(items?.checks.some((name) => name.includes("quantity")), "quantity is guarded by a check");

  // No rows anywhere: a description, not a data dump.
  assert.ok(!("rows" in (tables[0] as unknown as Record<string, unknown>)));
});

test("every business question answers from real data without error", async () => {
  await withPgClient(connectionString, async (client) => {
    const results = {} as Record<string, { columns: string[]; rows: Record<string, unknown>[] }>;
    for (const question of BUSINESS_QUESTIONS) {
      results[question] = await runBusinessQuestion(client, DEMO_ORG_ID, question, 3);
      assert.ok(results[question].columns.length > 0, `${question}: returns named columns`);
      assert.ok(results[question].rows.length > 0, `${question}: returns at least one row for the demo company`);
    }

    assert.equal(results.monthly_revenue.rows.length, 12, "a year of months");
    assert.equal(results.top_products.rows.length, 3, "limit is respected");
    assert.ok(results.top_products.rows.length <= 3);
    assert.equal(results.average_order_value.rows.length, 1);
    assert.ok(Number(results.average_order_value.rows[0]?.average_order_value) > 0);

    const statuses = results.order_status_breakdown.rows.map((row) => String(row.status));
    assert.ok(statuses.length > 1, "more than one status is in use");
    for (const status of statuses) {
      assert.ok(
        ["pending", "paid", "shipped", "delivered", "cancelled"].includes(status),
        `unexpected status ${status}`,
      );
    }

    assert.ok(
      results.price_history_changes.rows.some((row) => row.product === "Olive Oil 1L"),
      "a product whose price rose is reported",
    );
    assert.ok(
      results.single_sale_products.rows.some((row) => row.product === "Yuzu Sparkling Tea"),
      "the product with a single sale is reported",
    );
  });
});

test("questions are scoped to the caller's company", async () => {
  const orgA = orgId("scope-a");
  const orgB = orgId("scope-b");

  await withPgClient(connectionString, async (client) => {
    try {
      await seedTenant(client, orgA);

      // B has no data yet: the same question answers with no rows, not A's rows.
      const empty = await runBusinessQuestion(client, orgB, "top_products", 5);
      assert.equal(empty.rows.length, 0, "a company with no sales sees none of another company's");

      await ensureSeed(client, orgB);

      const a = await runBusinessQuestion(client, orgA, "monthly_revenue", 5);
      const b = await runBusinessQuestion(client, orgB, "monthly_revenue", 5);
      const everything = await client.query<{ total: number }>(
        "select coalesce(sum(quantity * unit_price), 0)::float8 as total from order_items",
      );

      const sum = (rows: Record<string, unknown>[]) =>
        rows.reduce((total, row) => total + Number(row.revenue ?? 0), 0);

      assert.ok(sum(a.rows) > 0);
      assert.equal(Math.round(sum(a.rows) * 100), Math.round(sum(b.rows) * 100), "each company sees its own copy");
      assert.ok(
        Math.round(sum(a.rows) * 100) < Math.round(Number(everything.rows[0]?.total) * 100),
        "neither company sees the other's revenue",
      );

      // A product lookup for A must only name A's products.
      const products = await runBusinessQuestion(client, orgA, "top_products", 20);
      const ids = products.rows.map((row) => String(row.product));
      const owned = await client.query<{ name: string }>(
        "select name from products where org_id = $1",
        [orgA],
      );
      const ownedNames = new Set(owned.rows.map((row) => row.name));
      for (const name of ids) assert.ok(ownedNames.has(name), `${name} belongs to the caller`);
    } finally {
      await cleanup(client, orgA);
      await cleanup(client, orgB);
    }
  });
});

test("ensureSeed fills a new company once, and copies the flat rows too", async () => {
  const org = orgId("autoseed");

  await withPgClient(connectionString, async (client) => {
    try {
      assert.equal(await ensureSeed(client, org), true, "first read seeds");
      const afterFirst = await countRows(client, org);
      assert.ok(afterFirst.orders > 0, "the company now has orders");
      assert.ok(afterFirst.orderItems > afterFirst.orders, "and order lines");
      assert.ok(afterFirst.flatRows > 0, "the flat spreadsheet came along for compare_designs");

      assert.equal(await ensureSeed(client, org), false, "later reads do not seed again");
      assert.deepEqual(await countRows(client, org), afterFirst);
    } finally {
      await cleanup(client, org);
    }
  });
});

test("compare_designs shows the seeded company's own anomalies, with exact numbers", async () => {
  const org = orgId("compare");

  await withPgClient(connectionString, async (client) => {
    try {
      await ensureSeed(client, org);
      const comparison = await compareDesigns(client, org);
      const metric = (name: string) => comparison.differences.find((d) => d.metric === name);

      const lines = metric("Order lines");
      assert.ok(Number(lines?.normalized) > Number(lines?.flat), "splitting multi-product cells adds lines");
      assert.equal(
        Number(lines?.normalized) - Number(lines?.flat),
        2,
        "the demo company's spreadsheet has two multi-product cells, each adding one line",
      );

      const revenue = metric("Revenue");
      assert.ok(Number(revenue?.normalized) > Number(revenue?.flat), "the flat total misses the mixed cells");

      const conflicting = metric("Customers with conflicting cities");
      assert.ok(Number(conflicting?.flat) >= 1, "the moved customer has two cities in the flat table");
      assert.equal(Number(conflicting?.normalized), 0);

      const caseVariants = metric("Customers whose city spells differently only by case");
      assert.ok(Number(caseVariants?.flat) >= 1, "Karachi and karachi are found");
      assert.equal(Number(caseVariants?.normalized), 0);

      assert.ok(
        comparison.anomalies.some((text) => text.includes("Update anomaly")),
        "the update anomaly is explained",
      );
      assert.ok(
        comparison.anomalies.some((text) => text.includes("Delete anomaly")),
        "the delete anomaly is explained",
      );

      // The numbers are this company's own: another seeded company gives the
      // same shape, while a company with no flat rows gives zero rows, not theirs.
      const other = orgId("compare-other");
      try {
        const empty = await compareDesigns(client, other);
        assert.equal(Number(empty.differences.find((d) => d.metric === "Order lines")?.flat), 0);
      } finally {
        await cleanup(client, other);
      }
    } finally {
      await cleanup(client, org);
    }
  });
});
