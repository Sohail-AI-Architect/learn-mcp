import type { DbClient as Client } from "./db.ts";

/**
 * Copies the demo company's sales dataset into another company's org_id.
 *
 * Two reasons it lives in src/ rather than db/: the tools call it at run time
 * (`answer_business_question` and `compare_designs` seed the caller's company on
 * first read, so a new sign-in sees real data immediately), and the command-line
 * script uses the same function, so the two can never drift apart.
 *
 * Safe to run more than once:
 *   * categories, customers and products are upserted by their composite key
 *   * orders and order_items are inserted only if missing, so history is never
 *     rewritten
 *   * the staging rows (the messy spreadsheet, kept for compare_designs) are
 *     copied only when the company has none
 *
 * Every insert starts with the target org_id, so no demo row can leak into the
 * caller's company and no row can point at another company's key.
 */

export const DEMO_ORG_ID = "org-demo-stockroom";

export type SeedResult = {
  orgId: string;
  categories: number;
  customers: number;
  products: number;
  orders: number;
  orderItems: number;
  flatRows: number;
};

// Company ids come from the sign-in database (a UUID) or the demo company name.
// This is a shape check, not an authorization check: the caller's org id is
// always the one resolved from the verified token.
const ORG_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;

export async function seedTenant(
  client: Client,
  orgId: string,
  demoOrgId: string = DEMO_ORG_ID,
): Promise<SeedResult> {
  if (!ORG_ID_PATTERN.test(orgId)) {
    throw new Error(
      "orgId must be 3-64 characters of letters, digits, hyphen or underscore (for example org-demo-stockroom).",
    );
  }

  const demo = await client.query<{ count: string }>(
    "select count(*) as count from orders where org_id = $1",
    [demoOrgId],
  );
  if (Number(demo.rows[0]?.count ?? 0) === 0) {
    throw new Error(
      `The demo company ${demoOrgId} has no orders. Run the migrations first (npm run db:migrate).`,
    );
  }

  await client.query("begin");
  try {
    await client.query(
      `insert into categories (org_id, category_id, name)
       select $1, category_id, name from categories where org_id = $2
       on conflict (org_id, category_id) do update set name = excluded.name`,
      [orgId, demoOrgId],
    );

    await client.query(
      `insert into customers (org_id, customer_id, name, email, city)
       select $1, customer_id, name, email, city from customers where org_id = $2
       on conflict (org_id, customer_id) do update
         set name = excluded.name, email = excluded.email, city = excluded.city`,
      [orgId, demoOrgId],
    );

    await client.query(
      `insert into products (org_id, product_id, name, category_id, list_price)
       select $1, product_id, name, category_id, list_price from products where org_id = $2
       on conflict (org_id, product_id) do update
         set name = excluded.name,
             category_id = excluded.category_id,
             list_price = excluded.list_price`,
      [orgId, demoOrgId],
    );

    await client.query(
      `insert into orders (org_id, order_id, customer_id, ordered_at, status)
       select $1, order_id, customer_id, ordered_at, status from orders where org_id = $2
       on conflict (org_id, order_id) do nothing`,
      [orgId, demoOrgId],
    );

    await client.query(
      `insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
       select $1, order_id, line_no, product_id, quantity, unit_price
       from order_items where org_id = $2
       on conflict (org_id, order_id, line_no) do nothing`,
      [orgId, demoOrgId],
    );

    // The un-normalized spreadsheet, with this company's org_id. It keeps the
    // planted problems (multi-product cells, conflicting cities) so
    // compare_designs can show what the flat design does to this company's data.
    await client.query(
      `insert into staging.flat_sales
         (org_id, order_id, order_date, customer_name, customer_email, customer_city,
          product_name, product_category, unit_price, quantity)
       select $1, order_id, order_date, customer_name, customer_email, customer_city,
              product_name, product_category, unit_price, quantity
       from staging.flat_sales
       where org_id = $2
         and not exists (select 1 from staging.flat_sales where org_id = $1)`,
      [orgId, demoOrgId],
    );

    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }

  return countRows(client, orgId);
}

export async function countRows(client: Client, orgId: string): Promise<SeedResult> {
  const result = await client.query<{
    categories: string;
    customers: string;
    products: string;
    orders: string;
    order_items: string;
    flat_rows: string;
  }>(
    `select
       (select count(*) from categories   where org_id = $1) as categories,
       (select count(*) from customers    where org_id = $1) as customers,
       (select count(*) from products     where org_id = $1) as products,
       (select count(*) from orders       where org_id = $1) as orders,
       (select count(*) from order_items  where org_id = $1) as order_items,
       (select count(*) from staging.flat_sales where org_id = $1) as flat_rows`,
    [orgId],
  );
  const row = result.rows[0];
  return {
    orgId,
    categories: Number(row?.categories ?? 0),
    customers: Number(row?.customers ?? 0),
    products: Number(row?.products ?? 0),
    orders: Number(row?.orders ?? 0),
    orderItems: Number(row?.order_items ?? 0),
    flatRows: Number(row?.flat_rows ?? 0),
  };
}

/**
 * Seeds a company the first time it asks a question, so a brand-new sign-in is
 * not met with "you have no sales". One count query, then the copy.
 */
export async function ensureSeed(client: Client, orgId: string): Promise<boolean> {
  const existing = await client.query<{ count: string }>(
    "select count(*) as count from orders where org_id = $1",
    [orgId],
  );
  const orders = Number(existing.rows[0]?.count ?? 0);
  if (orders > 0) return false;
  await seedTenant(client, orgId);
  return true;
}
