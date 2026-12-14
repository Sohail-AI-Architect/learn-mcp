-- 0004_third_normal_form.sql
--
-- Rule (3NF): no non-key column depends on another non-key column. Each fact
-- lives once, in the table that describes it.
--
-- Offending column in staging.products_2nf:
--   * category -- 'Snacks', 'Beverages', ... depends on the category, not on
--     the product, so the same name is repeated for every product in it
--     (renaming a category means editing many rows and missing some).
--
-- This migration creates the production tables -- customers, categories,
-- products, orders and order_items -- and makes every one of them tenant-safe:
--
--   * org_id is on every row and inside every primary key, e.g.
--     (org_id, order_id), and every foreign key carries org_id too, so a row
--     can never point at another company's row.
--   * NOT NULL, CHECK and UNIQUE constraints state the rules in the database
--     itself, so an import script cannot sneak a bad row past the tools.
--   * order_items.unit_price stays on purpose: the price paid is a fact about
--     the sale, and must not change when the catalog price does.

create table categories (
  org_id text not null,
  category_id text not null,
  name text not null,
  primary key (org_id, category_id),
  unique (org_id, name),
  constraint categories_name_not_blank check (length(btrim(name)) > 0)
);

comment on table categories is
  'One row per product category within a company. The category name lives here once.';

insert into categories (org_id, category_id, name)
select distinct
  org_id,
  'cat-' || left(md5(btrim(category)), 8),
  btrim(category)
from staging.products_2nf;

create table customers (
  org_id text not null,
  customer_id text not null,
  name text not null,
  email text not null,
  city text not null,
  primary key (org_id, customer_id),
  unique (org_id, email),
  constraint customers_name_not_blank check (length(btrim(name)) > 0),
  constraint customers_email_shape check (position('@' in email) > 1)
);

comment on table customers is
  'One row per customer within a company. A customer exists whether or not they have ever ordered.';

insert into customers (org_id, customer_id, name, email, city)
select org_id, customer_id, name, email, city
from staging.customers_2nf;

create table products (
  org_id text not null,
  product_id text not null,
  name text not null,
  category_id text not null,
  list_price numeric(12, 2) not null,
  primary key (org_id, product_id),
  unique (org_id, name),
  constraint products_category_fk
    foreign key (org_id, category_id) references categories (org_id, category_id),
  constraint products_list_price_not_negative check (list_price >= 0),
  constraint products_name_not_blank check (length(btrim(name)) > 0)
);

comment on table products is
  'One row per product within a company. list_price is today''s price; the price paid is on order_items.';

insert into products (org_id, product_id, name, category_id, list_price)
select
  p.org_id,
  p.product_id,
  p.name,
  'cat-' || left(md5(btrim(p.category)), 8),
  p.list_price
from staging.products_2nf p;

create table orders (
  org_id text not null,
  order_id text not null,
  customer_id text not null,
  ordered_at date not null,
  primary key (org_id, order_id),
  constraint orders_customer_fk
    foreign key (org_id, customer_id) references customers (org_id, customer_id),
  constraint orders_ordered_at_reasonable check (ordered_at >= date '2000-01-01')
);

comment on table orders is
  'One row per order within a company. The customer is referenced by key, so their details are stored once.';

insert into orders (org_id, order_id, customer_id, ordered_at)
select org_id, order_id, customer_id, order_date
from staging.orders_2nf;

create table order_items (
  org_id text not null,
  order_id text not null,
  line_no integer not null,
  product_id text not null,
  quantity integer not null,
  -- A copy kept on purpose: the price at the time of sale.
  unit_price numeric(12, 2) not null,
  primary key (org_id, order_id, line_no),
  constraint order_items_order_fk
    foreign key (org_id, order_id) references orders (org_id, order_id),
  constraint order_items_product_fk
    foreign key (org_id, product_id) references products (org_id, product_id),
  constraint order_items_line_no_positive check (line_no > 0),
  constraint order_items_quantity_positive check (quantity > 0),
  constraint order_items_unit_price_not_negative check (unit_price >= 0)
);

comment on table order_items is
  'One row per line of an order. unit_price is the price paid, kept on purpose so catalog price changes never rewrite history.';

insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
select org_id, order_id, line_no, product_id, quantity, unit_price
from staging.order_items_2nf;

-- Queries always filter by org_id first, so every index starts with it.
create index orders_customer_idx on orders (org_id, customer_id);
create index orders_ordered_at_idx on orders (org_id, ordered_at);
create index order_items_product_idx on order_items (org_id, product_id);

-- Every row made it across, and every company is represented.
do $$
declare
  missing_categories integer;
  missing_products integer;
  missing_orders integer;
  missing_items integer;
begin
  select count(*) into missing_categories from staging.products_2nf s
    where not exists (select 1 from categories c where c.org_id = s.org_id and c.category_id = 'cat-' || left(md5(btrim(s.category)), 8));

  select count(*) into missing_products from staging.products_2nf s
    where not exists (select 1 from products p where p.org_id = s.org_id and p.product_id = s.product_id);

  select count(*) into missing_orders from staging.orders_2nf s
    where not exists (select 1 from orders o where o.org_id = s.org_id and o.order_id = s.order_id);

  select count(*) into missing_items from staging.order_items_2nf s
    where not exists (
      select 1 from order_items i
      where i.org_id = s.org_id and i.order_id = s.order_id and i.line_no = s.line_no
    );

  if missing_categories + missing_products + missing_orders + missing_items > 0 then
    raise exception '3NF backfill incomplete: categories %, products %, orders %, items %',
      missing_categories, missing_products, missing_orders, missing_items;
  end if;
end $$;
