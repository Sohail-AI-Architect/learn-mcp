-- 0003_second_normal_form.sql
--
-- Rule (2NF): every non-key column depends on the WHOLE key, not on part of it.
--
-- In staging.sales_1nf the key is (org_id, order_id, line_no). The columns that
-- break 2NF are the ones that depend on only part of that key:
--   * customer_name, customer_email, customer_city depend on order_id alone
--   * product_name, product_category, unit_price   depend on the product alone
--
-- So they move into tables of their own, and the order line keeps only keys
-- plus the facts that belong to the line itself (quantity, and the price paid,
-- which is kept on purpose: see 0004).
--
-- Still not 3NF: products_2nf carries the category's name, which depends on the
-- category, not on the product.

create table staging.customers_2nf (
  org_id text not null,
  customer_id text not null,
  name text not null,
  email text not null,
  city text not null,
  primary key (org_id, customer_id),
  unique (org_id, email)
);

-- One row per customer. The city conflict is resolved by keeping the value from
-- the customer's most recent order; the older values were stale copies.
insert into staging.customers_2nf (org_id, customer_id, name, email, city)
select distinct on (org_id, lower(btrim(customer_email)))
  org_id,
  'cust-' || left(md5(lower(btrim(customer_email))), 10) as customer_id,
  btrim(customer_name) as name,
  lower(btrim(customer_email)) as email,
  btrim(customer_city) as city
from staging.sales_1nf
order by org_id, lower(btrim(customer_email)), order_date desc, order_id desc;

create table staging.products_2nf (
  org_id text not null,
  product_id text not null,
  name text not null,
  category text not null,
  list_price numeric(10, 2) not null,
  primary key (org_id, product_id),
  unique (org_id, name),
  constraint products_2nf_list_price_not_negative check (list_price >= 0)
);

-- One row per product, priced at its most recent sale (its current list price).
insert into staging.products_2nf (org_id, product_id, name, category, list_price)
select distinct on (org_id, product_name)
  org_id,
  'prod-' || left(md5(btrim(product_name)), 10) as product_id,
  btrim(product_name),
  product_category,
  unit_price
from staging.sales_1nf
order by org_id, product_name, order_date desc, order_id desc;

create table staging.orders_2nf (
  org_id text not null,
  order_id text not null,
  order_date date not null,
  customer_id text not null,
  primary key (org_id, order_id),
  constraint orders_2nf_customer_fk
    foreign key (org_id, customer_id) references staging.customers_2nf (org_id, customer_id)
);

insert into staging.orders_2nf (org_id, order_id, order_date, customer_id)
select distinct
  org_id,
  order_id,
  order_date,
  'cust-' || left(md5(lower(btrim(customer_email))), 10)
from staging.sales_1nf;

create table staging.order_items_2nf (
  org_id text not null,
  order_id text not null,
  line_no integer not null,
  product_id text not null,
  quantity integer not null,
  -- The price at the time of sale, not the catalog price: a deliberate copy.
  unit_price numeric(10, 2) not null,
  primary key (org_id, order_id, line_no),
  constraint order_items_2nf_order_fk
    foreign key (org_id, order_id) references staging.orders_2nf (org_id, order_id),
  constraint order_items_2nf_product_fk
    foreign key (org_id, product_id) references staging.products_2nf (org_id, product_id),
  constraint order_items_2nf_quantity_positive check (quantity > 0),
  constraint order_items_2nf_unit_price_not_negative check (unit_price >= 0)
);

insert into staging.order_items_2nf (org_id, order_id, line_no, product_id, quantity, unit_price)
select
  org_id,
  order_id,
  line_no,
  'prod-' || left(md5(btrim(product_name)), 10),
  quantity,
  unit_price
from staging.sales_1nf;

-- No row may be left behind by the split.
do $$
declare
  source_rows integer;
  item_rows integer;
begin
  select count(*) into source_rows from staging.sales_1nf;
  select count(*) into item_rows from staging.order_items_2nf;

  if source_rows <> item_rows then
    raise exception '2NF split lost rows: expected %, got %', source_rows, item_rows;
  end if;
end $$;
