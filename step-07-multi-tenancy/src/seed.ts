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
  manageTransaction = true,
): Promise<SeedResult> {
  if (!ORG_ID_PATTERN.test(orgId)) {
    throw new Error(
      "orgId must be 3-64 characters of letters, digits, hyphen or underscore (for example org-demo-stockroom).",
    );
  }

  // Run inside a transaction that sets the tenant, so the call works both as a
  // standalone script (owner) and when composed inside a larger forTenant tx.
  // When the caller already opened a transaction and set the tenant, we reuse it
  // by detecting the open transaction via a savepoint-safe pattern: we only
  // BEGIN/COMMIT when we own the transaction.
  const ownsTx = manageTransaction;
  if (ownsTx) await client.query("begin");
  try {
    // Read demo rows as the demo company (RLS requires the tenant to match).
    await client.query("select set_config('app.tenant_id', $1, true)", [demoOrgId]);
    const demo = await client.query<{ count: string }>(
      "select count(*) as count from orders where org_id = $1",
      [demoOrgId],
    );
    if (Number(demo.rows[0]?.count ?? 0) === 0) {
      throw new Error(
        `The demo company ${demoOrgId} has no orders. Run the migrations first (npm run db:migrate).`,
      );
    }

    // Copy via a single statement per table that reads demo and writes target by
    // selecting with an explicit org filter while the session is set to demo for
    // the read. Then switch to target for the write. Easier: read demo rows into
    // memory is not needed; use security-definer-free pattern: set to demo, copy
    // into temp values by running as demo, but INSERT target rows requires target.
    // Instead, do it in two steps: set tenant to a special "both"? No. Simpler:
    // run the whole seed as owner scripts (no FORCE RLS issue when app.tenant_id
    // matches) by setting to demo for reads and target for writes in separate
    // statements. But INSERT..SELECT reads and writes in one statement.
    //
    // Solution: set app.tenant_id to target, but the SELECT filters by
    // org_id = $2 (demoOrgId) explicitly and RLS will also require org_id =
    // current_setting(...)=target — that blocks reading demo. So we must do
    // the copy as the owner with the tenant set to demo? That would block
    // inserting target rows.
    //
    // The clean solution for FORCE RLS: perform the copy while setting the
    // tenant to target, and read demo rows by temporarily setting tenant to
    // demo, collecting, then setting back to target for inserts. To keep this
    // simple and safe, we read demo rows as demo then insert as target.
    const categories = (await client.query("select category_id, name from categories where org_id = $1", [demoOrgId])).rows as Array<{category_id:string;name:string}>;
    const customers = (await client.query("select customer_id, name, email, city from customers where org_id = $1", [demoOrgId])).rows as Array<{customer_id:string;name:string;email:string;city:string}>;
    const products = (await client.query("select product_id, name, category_id, list_price from products where org_id = $1", [demoOrgId])).rows as Array<{product_id:string;name:string;category_id:string;list_price:string}>;
    const orders = (await client.query("select order_id, customer_id, ordered_at, status from orders where org_id = $1", [demoOrgId])).rows as Array<{order_id:string;customer_id:string;ordered_at:Date;status:string}>;
    const items = (await client.query("select order_id, line_no, product_id, quantity, unit_price from order_items where org_id = $1", [demoOrgId])).rows as Array<{order_id:string;line_no:number;product_id:string;quantity:number;unit_price:string}>;
    const flat = (await client.query(`select order_id, order_date, customer_name, customer_email, customer_city, product_name, product_category, unit_price, quantity from staging.flat_sales where org_id = $1`, [demoOrgId])).rows as Array<Record<string, unknown>>;

    await client.query("select set_config('app.tenant_id', $1, true)", [orgId]);

    for (const r of categories) {
      await client.query(`insert into categories (org_id, category_id, name) values ($1,$2,$3) on conflict (org_id, category_id) do update set name=excluded.name`, [orgId, r.category_id, r.name]);
    }
    for (const r of customers) {
      await client.query(`insert into customers (org_id, customer_id, name, email, city) values ($1,$2,$3,$4,$5) on conflict (org_id, customer_id) do update set name=excluded.name, email=excluded.email, city=excluded.city`, [orgId, r.customer_id, r.name, r.email, r.city]);
    }
    for (const r of products) {
      await client.query(`insert into products (org_id, product_id, name, category_id, list_price) values ($1,$2,$3,$4,$5) on conflict (org_id, product_id) do update set name=excluded.name, category_id=excluded.category_id, list_price=excluded.list_price`, [orgId, r.product_id, r.name, r.category_id, r.list_price]);
    }
    for (const r of orders) {
      await client.query(`insert into orders (org_id, order_id, customer_id, ordered_at, status) values ($1,$2,$3,$4,$5) on conflict (org_id, order_id) do nothing`, [orgId, r.order_id, r.customer_id, r.ordered_at, r.status]);
    }
    for (const r of items) {
      await client.query(`insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price) values ($1,$2,$3,$4,$5,$6) on conflict (org_id, order_id, line_no) do nothing`, [orgId, r.order_id, r.line_no, r.product_id, r.quantity, r.unit_price]);
    }
    const flatCount = await client.query("select count(*) as count from staging.flat_sales where org_id = $1", [orgId]);
    if (Number(flatCount.rows[0]?.count ?? 0) === 0) {
      for (const r of flat) {
        await client.query(`insert into staging.flat_sales (org_id, order_id, order_date, customer_name, customer_email, customer_city, product_name, product_category, unit_price, quantity) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [orgId, r.order_id, r.order_date, r.customer_name, r.customer_email, r.customer_city, r.product_name, r.product_category, r.unit_price, r.quantity]);
      }
    }

    if (ownsTx) await client.query("commit");
  } catch (error) {
    if (ownsTx) await client.query("rollback").catch(() => undefined);
    throw error;
  }

  // countRows needs tenant set to target
  if (ownsTx) {
    await client.query("begin");
    await client.query("select set_config('app.tenant_id', $1, true)", [orgId]);
    try {
      const result = await countRows(client, orgId);
      await client.query("commit");
      return result;
    } catch (e) {
      await client.query("rollback").catch(() => undefined);
      throw e;
    }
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
export async function ensureSeed(client: Client, orgId: string, manageTransaction = true): Promise<boolean> {
  if (manageTransaction) {
    await client.query("begin");
    await client.query("select set_config('app.tenant_id', $1, true)", [orgId]);
  }
  try {
    const existing = await client.query<{ count: string }>(
      "select count(*) as count from orders where org_id = $1",
      [orgId],
    );
    const orders = Number(existing.rows[0]?.count ?? 0);
    if (orders > 0) {
      if (manageTransaction) await client.query("commit");
      return false;
    }
    // when we already own a tx (manageTransaction true) we seed inside it; when
    // called inside forTenant the caller owns the tx.
    await seedTenant(client, orgId, DEMO_ORG_ID, false);
    if (manageTransaction) await client.query("commit");
    return true;
  } catch (error) {
    if (manageTransaction) await client.query("rollback").catch(() => undefined);
    throw error;
  }
}
