import type { Client } from "pg";

export type InventoryProduct = { product_id: string; sku: string; name: string; supplier_id: string; supplier_name: string; reorder_point: number; reorder_qty: number; unit_cost: number; on_hand: number };
export type StockMovement = { movement_id: string; product_id: string; delta: number; reason: string; created_at: string };
export type Supplier = { supplier_id: string; name: string; email: string | null; lead_time_days: number };
export type PurchaseOrder = { po_id: string; supplier_id: string; supplier_name: string; status: string; created_by: string | null; created_at: string; note: string | null; items: Array<{ product_id: string; sku: string; name: string; quantity: number; unit_cost: number; line_total: number }>; total: number };

export async function listSuppliers(client: Client): Promise<Supplier[]> {
  const r = await client.query(`select supplier_id, name, email, lead_time_days from inventory_suppliers order by name asc`);
  return r.rows as Supplier[];
}

export async function listInventoryProducts(client: Client): Promise<InventoryProduct[]> {
  const r = await client.query(
    `select p.product_id, p.sku, p.name, p.supplier_id, s.name as supplier_name,
            p.reorder_point, p.reorder_qty, p.unit_cost::float8 as unit_cost,
            coalesce(l.on_hand,0)::int as on_hand
       from inventory_products p
       join inventory_suppliers s on s.org_id=p.org_id and s.supplier_id=p.supplier_id
       left join inventory_stock_levels l on l.org_id=p.org_id and l.product_id=p.product_id
      order by p.name asc`
  );
  return r.rows as InventoryProduct[];
}

export async function getInventoryDashboard(client: Client) {
  const products = await listInventoryProducts(client);
  const low = products.filter((p) => p.on_hand <= p.reorder_point);
  const totalOnHand = products.reduce((s, p) => s + p.on_hand, 0);
  const totalValue = products.reduce((s, p) => s + p.on_hand * Number(p.unit_cost), 0);
  const po = await client.query(`select status, count(*)::int as count from inventory_purchase_orders group by status order by status`);
  const recent = await client.query(
    `select m.movement_id, m.product_id, p.name as product_name, m.delta, m.reason, m.created_at
       from inventory_stock_movements m join inventory_products p on p.org_id=m.org_id and p.product_id=m.product_id
      order by m.created_at desc limit 8`
  );
  return {
    kpis: [
      { label: "Products", value: products.length },
      { label: "Low stock items", value: low.length },
      { label: "Units on hand", value: totalOnHand },
      { label: "Stock value", value: Number(totalValue.toFixed(2)) },
    ],
    lowStock: low.map((p) => ({ product_id: p.product_id, sku: p.sku, name: p.name, on_hand: p.on_hand, reorder_point: p.reorder_point, reorder_qty: p.reorder_qty, supplier_name: p.supplier_name })),
    purchaseOrdersByStatus: po.rows,
    recentMovements: recent.rows,
  };
}

export async function getPurchaseOrder(client: Client, poId: string): Promise<PurchaseOrder | null> {
  const po = await client.query(
    `select po.po_id, po.supplier_id, s.name as supplier_name, po.status, po.created_by, po.created_at, po.note
       from inventory_purchase_orders po join inventory_suppliers s on s.org_id=po.org_id and s.supplier_id=po.supplier_id
      where po.po_id=$1`, [poId]
  );
  if (!po.rows[0]) return null;
  const items = await client.query(
    `select i.product_id, p.sku, p.name, i.quantity, i.unit_cost::float8 as unit_cost, (i.quantity*i.unit_cost)::float8 as line_total
       from inventory_purchase_order_items i join inventory_products p on p.org_id=i.org_id and p.product_id=i.product_id
      where i.po_id=$1 order by p.name asc`, [poId]
  );
  const total = items.rows.reduce((s: number, r: any) => s + Number(r.line_total), 0);
  return { ...(po.rows[0] as any), items: items.rows as any, total: Number(total.toFixed(2)) };
}

export async function createPurchaseOrder(client: Client, args: { supplier_id: string; items: Array<{ product_id: string; quantity: number }>; note?: string; created_by?: string }) {
  const supplier = await client.query(`select supplier_id from inventory_suppliers where supplier_id=$1`, [args.supplier_id]);
  if (!supplier.rows[0]) throw new Error(`Supplier not found: ${args.supplier_id}`);
  if (args.items.length === 0) throw new Error("At least one item is required.");
  const poId = `po-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,7)}`;
  await client.query(
    `insert into inventory_purchase_orders (org_id,po_id,supplier_id,status,created_by,note)
     values (current_setting('app.tenant_id', true), $1,$2,'submitted',$3,$4)`,
    [poId, args.supplier_id, args.created_by ?? null, args.note ?? null]
  );
  for (const item of args.items) {
    const prod = await client.query(`select product_id, unit_cost from inventory_products where product_id=$1 and supplier_id=$2`, [item.product_id, args.supplier_id]);
    if (!prod.rows[0]) throw new Error(`Product ${item.product_id} not found for supplier ${args.supplier_id}.`);
    await client.query(
      `insert into inventory_purchase_order_items (org_id,po_id,product_id,quantity,unit_cost)
       values (current_setting('app.tenant_id', true), $1,$2,$3,$4)`,
      [poId, item.product_id, item.quantity, prod.rows[0].unit_cost]
    );
  }
  return await getPurchaseOrder(client, poId);
}

export async function receiveStock(client: Client, args: { product_id: string; quantity: number; reason: string }) {
  if (!Number.isInteger(args.quantity) || args.quantity === 0) throw new Error("quantity must be a non-zero integer.");
  const prod = await client.query(`select product_id from inventory_products where product_id=$1`, [args.product_id]);
  if (!prod.rows[0]) throw new Error(`Product not found: ${args.product_id}`);
  const movementId = `mov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,7)}`;
  await client.query(
    `insert into inventory_stock_movements (org_id,movement_id,product_id,delta,reason)
     values (current_setting('app.tenant_id', true), $1,$2,$3,$4)`,
    [movementId, args.product_id, args.quantity, args.reason]
  );
  await client.query(
    `insert into inventory_stock_levels (org_id,product_id,on_hand,updated_at)
     values (current_setting('app.tenant_id', true), $1,$2,now())
     on conflict (org_id,product_id) do update set on_hand = inventory_stock_levels.on_hand + excluded.on_hand, updated_at=now()`,
    [args.product_id, args.quantity]
  );
  const row = await client.query(`select on_hand from inventory_stock_levels where product_id=$1`, [args.product_id]);
  return { movement_id: movementId, product_id: args.product_id, delta: args.quantity, on_hand: Number(row.rows[0]?.on_hand ?? 0) };
}
