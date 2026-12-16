-- 0017_inventory.sql
-- Stockroom Inventory (Step 21 capstone): suppliers, inventory products, stock movements,
-- purchase orders. 3NF, tenant-scoped (org_id in every key/FK), RLS.

create table if not exists inventory_suppliers (
  org_id text not null,
  supplier_id text not null,
  name text not null,
  email text,
  lead_time_days integer not null default 7,
  primary key (org_id, supplier_id),
  unique (org_id, name),
  constraint inventory_suppliers_name_not_blank check (length(btrim(name)) > 0),
  constraint inventory_suppliers_lead_time_positive check (lead_time_days >= 0)
);

create table if not exists inventory_products (
  org_id text not null,
  product_id text not null,
  sku text not null,
  name text not null,
  supplier_id text not null,
  reorder_point integer not null default 10,
  reorder_qty integer not null default 20,
  unit_cost numeric(12,2) not null default 0,
  primary key (org_id, product_id),
  unique (org_id, sku),
  constraint inventory_products_supplier_fk foreign key (org_id, supplier_id) references inventory_suppliers (org_id, supplier_id),
  constraint inventory_products_name_not_blank check (length(btrim(name)) > 0),
  constraint inventory_products_reorder_point_nonneg check (reorder_point >= 0),
  constraint inventory_products_reorder_qty_positive check (reorder_qty > 0),
  constraint inventory_products_unit_cost_nonneg check (unit_cost >= 0)
);

create table if not exists inventory_stock_movements (
  org_id text not null,
  movement_id text not null,
  product_id text not null,
  delta integer not null,
  reason text not null,
  created_at timestamptz not null default now(),
  primary key (org_id, movement_id),
  constraint inventory_stock_movements_product_fk foreign key (org_id, product_id) references inventory_products (org_id, product_id),
  constraint inventory_stock_movements_reason_not_blank check (length(btrim(reason)) > 0)
);

create table if not exists inventory_stock_levels (
  org_id text not null,
  product_id text not null,
  on_hand integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (org_id, product_id),
  constraint inventory_stock_levels_product_fk foreign key (org_id, product_id) references inventory_products (org_id, product_id)
);

create table if not exists inventory_purchase_orders (
  org_id text not null,
  po_id text not null,
  supplier_id text not null,
  status text not null default 'draft',
  created_by text,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  received_at timestamptz,
  note text,
  primary key (org_id, po_id),
  constraint inventory_po_supplier_fk foreign key (org_id, supplier_id) references inventory_suppliers (org_id, supplier_id),
  constraint inventory_po_status_check check (status in ('draft','submitted','approved','received','cancelled'))
);

create table if not exists inventory_purchase_order_items (
  org_id text not null,
  po_id text not null,
  product_id text not null,
  quantity integer not null,
  unit_cost numeric(12,2) not null,
  primary key (org_id, po_id, product_id),
  constraint inventory_po_items_po_fk foreign key (org_id, po_id) references inventory_purchase_orders (org_id, po_id) on delete cascade,
  constraint inventory_po_items_product_fk foreign key (org_id, product_id) references inventory_products (org_id, product_id),
  constraint inventory_po_items_qty_positive check (quantity > 0),
  constraint inventory_po_items_cost_nonneg check (unit_cost >= 0)
);

alter table inventory_suppliers enable row level security;
alter table inventory_suppliers force row level security;
drop policy if exists inventory_suppliers_tenant on inventory_suppliers;
create policy inventory_suppliers_tenant on inventory_suppliers
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table inventory_products enable row level security;
alter table inventory_products force row level security;
drop policy if exists inventory_products_tenant on inventory_products;
create policy inventory_products_tenant on inventory_products
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table inventory_stock_movements enable row level security;
alter table inventory_stock_movements force row level security;
drop policy if exists inventory_stock_movements_tenant on inventory_stock_movements;
create policy inventory_stock_movements_tenant on inventory_stock_movements
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table inventory_stock_levels enable row level security;
alter table inventory_stock_levels force row level security;
drop policy if exists inventory_stock_levels_tenant on inventory_stock_levels;
create policy inventory_stock_levels_tenant on inventory_stock_levels
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table inventory_purchase_orders enable row level security;
alter table inventory_purchase_orders force row level security;
drop policy if exists inventory_purchase_orders_tenant on inventory_purchase_orders;
create policy inventory_purchase_orders_tenant on inventory_purchase_orders
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table inventory_purchase_order_items enable row level security;
alter table inventory_purchase_order_items force row level security;
drop policy if exists inventory_po_items_tenant on inventory_purchase_order_items;
create policy inventory_po_items_tenant on inventory_purchase_order_items
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- Seed demo data for two sample companies (idempotent).
insert into inventory_suppliers (org_id,supplier_id,name,email,lead_time_days) values
  ('org_acme_shared','sup-acme-1','Acme Wholesale','orders@acmewholesale.test',5),
  ('org_acme_shared','sup-acme-2','North Farm Supply','hello@northfarm.test',7),
  ('org_globex_dedicated','sup-globex-1','Globex Source','supply@globex.test',4)
on conflict (org_id,supplier_id) do nothing;

insert into inventory_products (org_id,product_id,sku,name,supplier_id,reorder_point,reorder_qty,unit_cost) values
  ('org_acme_shared','ip-acme-1','ACME-TEA-001','Green Tea 24pk','sup-acme-1',20,40,8.50),
  ('org_acme_shared','ip-acme-2','ACME-COF-002','Coffee Beans 1kg','sup-acme-1',15,30,12.00),
  ('org_acme_shared','ip-acme-3','ACME-RICE-003','Basmati Rice 5kg','sup-acme-2',10,25,9.75),
  ('org_globex_dedicated','ip-globex-1','GLO-WATER-001','Sparkling Water 12pk','sup-globex-1',30,60,4.25),
  ('org_globex_dedicated','ip-globex-2','GLO-SNACK-002','Protein Bars 12pk','sup-globex-1',25,50,6.10)
on conflict (org_id,product_id) do nothing;

insert into inventory_stock_levels (org_id,product_id,on_hand,updated_at) values
  ('org_acme_shared','ip-acme-1',12,now()),
  ('org_acme_shared','ip-acme-2',30,now()),
  ('org_acme_shared','ip-acme-3',8,now()),
  ('org_globex_dedicated','ip-globex-1',18,now()),
  ('org_globex_dedicated','ip-globex-2',55,now())
on conflict (org_id,product_id) do nothing;

insert into inventory_stock_movements (org_id,movement_id,product_id,delta,reason) values
  ('org_acme_shared','mov-acme-1','ip-acme-1',12,'Initial stock count'),
  ('org_acme_shared','mov-acme-2','ip-acme-2',30,'Initial stock count'),
  ('org_acme_shared','mov-acme-3','ip-acme-3',8,'Initial stock count'),
  ('org_globex_dedicated','mov-globex-1','ip-globex-1',18,'Initial stock count'),
  ('org_globex_dedicated','mov-globex-2','ip-globex-2',55,'Initial stock count')
on conflict (org_id,movement_id) do nothing;

insert into inventory_purchase_orders (org_id,po_id,supplier_id,status,created_by,note) values
  ('org_acme_shared','po-acme-1001','sup-acme-1','submitted','seed','Restock tea and coffee'),
  ('org_globex_dedicated','po-globex-1001','sup-globex-1','draft','seed','Monthly water reorder')
on conflict (org_id,po_id) do nothing;

insert into inventory_purchase_order_items (org_id,po_id,product_id,quantity,unit_cost) values
  ('org_acme_shared','po-acme-1001','ip-acme-1',40,8.50),
  ('org_acme_shared','po-acme-1001','ip-acme-2',20,12.00),
  ('org_globex_dedicated','po-globex-1001','ip-globex-1',60,4.25)
on conflict (org_id,po_id,product_id) do nothing;
