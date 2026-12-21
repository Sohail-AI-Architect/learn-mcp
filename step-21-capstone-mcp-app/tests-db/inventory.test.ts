import assert from "node:assert/strict";
import { test } from "node:test";
import { forTenant, withPgClient } from "../src/db.ts";

const adminUrl = process.env.TEST_DATABASE_URL ?? "";
const connectorUrl = process.env.TEST_DATABASE_URL_CONNECTOR ?? process.env.DATABASE_URL ?? "";
const run = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
const orgA = `org-inv-a-${run}`;
const orgB = `org-inv-b-${run}`;

test("inventory tenant isolation: setup", async () => {
  assert.ok(adminUrl, "TEST_DATABASE_URL required");
  assert.ok(connectorUrl, "TEST_DATABASE_URL_CONNECTOR required");
  await withPgClient(adminUrl, async (client) => {
    for (const org of [orgA, orgB]) {
      await forTenant(client, { orgId: org }, async (tx) => {
        await tx.query(`insert into inventory_suppliers (org_id,supplier_id,name,email,lead_time_days) values ($1,$2,$3,$4,5) on conflict do nothing`, [org, `sup-${org}`, `Supplier ${org}`, `${org}@test.local`]);
        await tx.query(`insert into inventory_products (org_id,product_id,sku,name,supplier_id,reorder_point,reorder_qty,unit_cost) values ($1,$2,$3,$4,$5,1,2,1.00) on conflict do nothing`, [org, `prod-${org}`, `SKU-${org}`, `Product ${org}`, `sup-${org}`]);
        await tx.query(`insert into inventory_stock_levels (org_id,product_id,on_hand) values ($1,$2,$3) on conflict do nothing`, [org, `prod-${org}`, org===orgA?11:22]);
        await tx.query(`insert into inventory_purchase_orders (org_id,po_id,supplier_id,status,created_by,note) values ($1,$2,$3,'draft','seed','note') on conflict do nothing`, [org, `po-${org}`, `sup-${org}`]);
      });
    }
  });
});

test("inventory tenant isolation: connector cannot see other company's rows", async () => {
  await withPgClient(connectorUrl, async (client) => {
    await forTenant(client, { orgId: orgA }, async (tx) => {
      for (const table of ["inventory_suppliers","inventory_products","inventory_stock_levels","inventory_stock_movements","inventory_purchase_orders","inventory_purchase_order_items"]) {
        const rows = (await tx.query(`select org_id from ${table}`)).rows as Array<{org_id:string}>;
        const leaked = rows.filter((r) => r.org_id !== orgA);
        assert.equal(leaked.length, 0, `${table} leaked rows to ${orgA}`);
      }
      const levels = (await tx.query(`select product_id, on_hand::int as on_hand from inventory_stock_levels`)).rows as any[];
      assert.equal(levels.length, 1);
      assert.equal(levels[0].product_id, `prod-${orgA}`);
      assert.equal(Number(levels[0].on_hand), 11);
    });
  });
});

test("inventory tenant isolation: cleanup", async () => {
  await withPgClient(adminUrl, async (client) => {
    for (const org of [orgA, orgB]) {
      await forTenant(client, { orgId: org }, async (tx) => {
        await tx.query("delete from inventory_purchase_order_items where org_id=$1", [org]);
        await tx.query("delete from inventory_purchase_orders where org_id=$1", [org]);
        await tx.query("delete from inventory_stock_movements where org_id=$1", [org]);
        await tx.query("delete from inventory_stock_levels where org_id=$1", [org]);
        await tx.query("delete from inventory_products where org_id=$1", [org]);
        await tx.query("delete from inventory_suppliers where org_id=$1", [org]);
      });
    }
  });
});
