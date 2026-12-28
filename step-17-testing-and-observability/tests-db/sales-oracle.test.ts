import { test } from "node:test";
import assert from "node:assert/strict";
import { withPgClient, forTenant } from "../src/db.ts";
import { runBusinessQuestion } from "../src/sales.ts";

test("independent sales oracle covers cents, rank, UTC leap day, empty and foreign results", async () => {
  const url = process.env.TEST_DATABASE_URL_CONNECTOR;
  assert.ok(url);
  const orgId = crypto.randomUUID();
  await withPgClient(url, async client => {
    await forTenant(client, { orgId }, async tx => {
      await tx.query("set local time zone 'UTC'");
      const empty = await runBusinessQuestion(tx, orgId, "monthly_revenue");
      assert.deepEqual(empty.rows, []);
      await tx.query("insert into categories (org_id, category_id, name) values ($1,'c','Stock')", [orgId]);
      await tx.query("insert into customers (org_id, customer_id, name, email, city) values ($1,'a','Buyer','buyer@example.org','Karachi')", [orgId]);
      await tx.query("insert into products (org_id,product_id,category_id,name,list_price) values ($1,'p1','c','Tea',3.25),($1,'p2','c','Rice',2.95)", [orgId]);
      await tx.query(`insert into orders (org_id, order_id, customer_id, ordered_at, status) values
        ($1,'o1','a','2024-02-29T23:59:59Z','paid'),($1,'o2','a','2024-03-01T00:00:00Z','paid')`, [orgId]);
      await tx.query(`insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price) values
        ($1,'o1',1,'p1',3,3.25),($1,'o2',1,'p2',4,2.95)`, [orgId]);
      const sales = await runBusinessQuestion(tx, orgId, "monthly_revenue");
      assert.deepEqual(sales.rows, [
        { month: "2024-02", orders: 1, items: 3, revenue: 9.75 },
        { month: "2024-03", orders: 1, items: 4, revenue: 11.8 },
      ]);
      const top = await runBusinessQuestion(tx, orgId, "top_products", 1);
      assert.deepEqual(top.rows, [{ product: "Rice", category: "Stock", units: 4, revenue: 11.8 }]);
    });
    await forTenant(client, { orgId: crypto.randomUUID() }, async tx => {
      assert.deepEqual((await runBusinessQuestion(tx, orgId, "monthly_revenue")).rows, []);
    });
  });
});
