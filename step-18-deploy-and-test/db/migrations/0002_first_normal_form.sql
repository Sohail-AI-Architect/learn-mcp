-- 0002_first_normal_form.sql
--
-- Rule (1NF): every column holds one value, and there are no repeating groups.
--
-- Offending columns in staging.flat_sales:
--   * product_name: values like 'Classic Cola, Sea Salt Chips' hold two products
--   * quantity:     values like '2, 1' hold two quantities
--   * quantity was stored as text, so "2" and "2, 1" sat in the same column
--
-- This migration splits those cells into one row per product, and turns
-- quantity into a checked integer. The shape is still denormalized -- customer
-- and product details are still repeated on every row -- because 2NF and 3NF
-- come next.

create table staging.sales_1nf (
  org_id text not null,
  order_id text not null,
  -- Keeps each line distinct now that one order can have several rows.
  line_no integer not null,
  order_date date not null,
  customer_name text not null,
  customer_email text not null,
  customer_city text not null,
  product_name text not null,
  product_category text not null,
  unit_price numeric(10, 2) not null,
  quantity integer not null,
  primary key (org_id, order_id, line_no),
  constraint sales_1nf_quantity_positive check (quantity > 0),
  constraint sales_1nf_unit_price_not_negative check (unit_price >= 0)
);

insert into staging.sales_1nf (
  org_id, order_id, line_no, order_date,
  customer_name, customer_email, customer_city,
  product_name, product_category, unit_price, quantity
)
select
  f.org_id,
  f.order_id,
  row_number() over (partition by f.org_id, f.order_id order by f.row_id, parts.position)::integer as line_no,
  f.order_date,
  btrim(f.customer_name),
  lower(btrim(f.customer_email)),
  btrim(f.customer_city),
  btrim(parts.product_name),
  -- An atomic row keeps its own price and category: they are the facts about
  -- that sale. Only a split row, which has no price of its own, takes the
  -- product's current values from the atomic rows for the same product.
  coalesce(f.product_category, catalog.product_category),
  coalesce(f.unit_price, catalog.unit_price, 0),
  btrim(parts.quantity)::integer
from staging.flat_sales f
cross join lateral unnest(
  string_to_array(f.product_name, ','),
  string_to_array(f.quantity, ',')
) with ordinality as parts(product_name, quantity, position)
left join lateral (
  select x.product_category, x.unit_price
  from staging.flat_sales x
  where position(',' in x.product_name) = 0
    and btrim(x.product_name) = btrim(parts.product_name)
  order by x.order_date desc, x.row_id desc
  limit 1
) catalog on true
where btrim(parts.product_name) <> '';

-- The migration checks itself: splitting cells must not lose or invent a line.
do $$
declare
  expected integer;
  actual integer;
begin
  select coalesce(sum(cardinality(string_to_array(product_name, ','))), 0)
  into expected
  from staging.flat_sales;

  select count(*) into actual from staging.sales_1nf;

  if expected <> actual then
    raise exception '1NF split lost rows: expected %, got %', expected, actual;
  end if;
end $$;
