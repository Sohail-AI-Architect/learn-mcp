import { withPgClient } from "../src/db.ts";
import type { Client } from "pg";

/**
 * Demonstrates the three anomalies the flat spreadsheet causes, with the exact
 * SQL and its output. Every mutation runs inside a transaction that is rolled
 * back, so the demo can be re-run and the data stays as it was.
 *
 *   npm run db:anomalies
 *
 * The output is what NOTES.md quotes.
 */

const DEMO = "org-demo-stockroom";
const MOVED_CUSTOMER = "ayesha.khan@example.com";
const SINGLE_SALE_PRODUCT = "Yuzu Sparkling Tea";

function heading(title: string): void {
  console.log(`\n## ${title}\n`);
}

function showSql(sql: string): void {
  console.log("```sql");
  console.log(sql.trim());
  console.log("```\n");
}

function showRows(rows: Record<string, unknown>[]): void {
  if (rows.length === 0) {
    console.log("(no rows)\n");
    return;
  }
  const columns = Object.keys(rows[0] ?? {});
  console.log(`| ${columns.join(" | ")} |`);
  console.log(`| ${columns.map(() => "---").join(" | ")} |`);
  for (const row of rows) {
    console.log(`| ${columns.map((column) => format(row[column])).join(" | ")} |`);
  }
  console.log("");
}

function format(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

async function query(client: Client, sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const result = await client.query(sql, params);
  return result.rows as Record<string, unknown>[];
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL ?? "";
  await withPgClient(connectionString, async (client) => {
    heading("The flat table");
    const totals = await query(
      client,
      `select count(*) as rows, count(distinct order_id) as orders,
              count(distinct org_id) as companies
       from staging.flat_sales`,
    );
    showRows(totals);

    heading("1. Update anomaly: one customer, two cities");
    const citySql = `select customer_email, array_agg(distinct customer_city order by customer_city) as cities
from staging.flat_sales
where org_id = '${DEMO}'
group by customer_email
having count(distinct customer_city) > 1
order by customer_email`;
    showSql(citySql);
    showRows(await query(client, citySql));

    console.log(
      "Correcting the newest row by hand leaves the older rows stale, because the\n" +
        "city is copied onto every order line:\n",
    );
    await client.query("begin");
    try {
      await client.query(
        `update staging.flat_sales
set customer_city = 'Rawalpindi'
where org_id = $1 and lower(customer_email) = $2
  and order_date >= date '2026-06-01'`,
        [DEMO, MOVED_CUSTOMER],
      );
      const staleSql = `select customer_city, count(*) as rows
from staging.flat_sales
where org_id = '${DEMO}' and lower(customer_email) = '${MOVED_CUSTOMER}'
group by customer_city
order by customer_city`;
      showSql(staleSql);
      showRows(await query(client, staleSql));
    } finally {
      await client.query("rollback");
    }

    heading("2. Insert anomaly: a customer cannot exist without an order");
    const insertSql = `insert into staging.flat_sales
  (org_id, order_id, order_date, customer_name, customer_email, customer_city,
   product_name, product_category, unit_price, quantity)
values
  ('${DEMO}', null, date '2026-12-01', 'Nadia Iqbal', 'nadia.iqbal@example.com',
   'Sialkot', null, null, null, null)`;
    showSql(insertSql);
    await client.query("begin");
    try {
      await client.query(insertSql);
      console.log("Unexpectedly succeeded.\n");
    } catch (error) {
      console.log(`ERROR: ${(error as Error).message}\n`);
    } finally {
      await client.query("rollback");
    }
    console.log(
      "The only way to record her is to invent an order, and a product to go with it.\n" +
        "That fake sale then appears in revenue reports:\n",
    );
    await client.query("begin");
    try {
      await client.query(
        `insert into staging.flat_sales
  (org_id, order_id, order_date, customer_name, customer_email, customer_city,
   product_name, product_category, unit_price, quantity)
values ($1, 'SO-DEMO-FAKE-9999', date '2026-12-01', 'Nadia Iqbal',
        'nadia.iqbal@example.com', 'Sialkot', 'No product', 'Unknown', 0, '0')`,
        [DEMO],
      );
      showRows(
        await query(
          client,
          `select order_id, product_name, quantity, unit_price
from staging.flat_sales
where order_id = 'SO-DEMO-FAKE-9999'`,
        ),
      );
    } finally {
      await client.query("rollback");
    }

    heading("3. Delete anomaly: deleting the last sale deletes the product");
    const beforeSql = `select product_name, count(*) as rows
from staging.flat_sales
where product_name = '${SINGLE_SALE_PRODUCT}'
group by product_name`;
    showSql(beforeSql);
    showRows(await query(client, beforeSql));

    await client.query("begin");
    try {
      await client.query(
        `delete from staging.flat_sales where org_id = $1 and product_name = $2`,
        [DEMO, SINGLE_SALE_PRODUCT],
      );
      const afterSql = `select count(*) as rows_left
from staging.flat_sales
where product_name = '${SINGLE_SALE_PRODUCT}'`;
      showSql(afterSql);
      showRows(await query(client, afterSql));
      console.log("The product's name, category and price are gone with its only order.\n");
    } finally {
      await client.query("rollback");
    }
  });
}

main().catch((error: unknown) => {
  console.error(`Anomaly demo failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
