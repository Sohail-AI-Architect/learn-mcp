-- 0001_flat_sales.sql
--
-- Stage 1 of the walkthrough: the messy spreadsheet, exactly as it arrives from
-- a client. One row per order line, with the customer's name, email and city
-- and the product's name, category and price repeated on every row.
--
-- Nothing here is normalized yet. That is the point: the next three migrations
-- take this table through 1NF, 2NF and 3NF, and the anomalies it causes are
-- demonstrated in scripts/anomalies.ts.
--
-- Deliberate problems planted here:
--   * a few rows hold several products in one cell ("Classic Cola, Sea Salt
--     Chips") with a matching "2, 1" quantity cell  -> breaks 1NF
--   * the same customer appears with two cities (they moved, one city has a
--     typo in its case)                                -> update anomaly
--   * one product is sold exactly once                 -> delete anomaly
--   * a customer cannot exist without an order         -> insert anomaly

create schema if not exists staging;

create table staging.flat_sales (
  row_id bigserial primary key,
  org_id text not null,
  order_id text not null,
  order_date date not null,
  customer_name text not null,
  customer_email text not null,
  customer_city text not null,
  product_name text not null,
  product_category text not null,
  -- Null on the rows that squash several products into one cell, because one
  -- price cannot describe them.
  unit_price numeric(10, 2),
  -- Text, not integer: some cells say "2", some say "2, 1".
  quantity text not null
);

-- A year of sales for three companies. Generated deterministically so every
-- learner's database looks the same and the anomaly output is reproducible.
with orgs (org_id, code) as (
  values
    ('org-demo-stockroom', 'DEMO'),
    ('org-northwind', 'NW'),
    ('org-harbor', 'HBR')
),
customers (org_id, customer_name, customer_email, customer_city) as (
  values
    ('org-demo-stockroom', 'Ayesha Khan', 'ayesha.khan@example.com', 'Lahore'),
    ('org-demo-stockroom', 'Bilal Ahmed', 'bilal.ahmed@example.com', 'Karachi'),
    ('org-demo-stockroom', 'Chen Wei', 'chen.wei@example.com', 'Islamabad'),
    ('org-demo-stockroom', 'Fatima Noor', 'fatima.noor@example.com', 'Multan'),
    ('org-demo-stockroom', 'Usman Tariq', 'usman.tariq@example.com', 'Faisalabad'),
    ('org-northwind', 'Emma Clarke', 'emma.clarke@northwind.example', 'Manchester'),
    ('org-northwind', 'Liam O''Brien', 'liam.obrien@northwind.example', 'Leeds'),
    ('org-northwind', 'Sofia Rossi', 'sofia.rossi@northwind.example', 'Bristol'),
    ('org-harbor', 'Grace Lim', 'grace.lim@harbor.example', 'Singapore'),
    ('org-harbor', 'Daniel Tan', 'daniel.tan@harbor.example', 'Singapore'),
    -- The same person buys from two companies. Per-company uniqueness must
    -- allow this; a global unique email would wrongly refuse her.
    ('org-harbor', 'Ayesha Khan', 'ayesha.khan@example.com', 'Singapore')
),
customers_ranked as (
  select
    c.*,
    row_number() over (partition by org_id order by customer_email) as customer_no,
    count(*) over (partition by org_id) as customer_count
  from customers c
),
catalog (product_name, category, list_price, price_rise_from) as (
  values
    ('Classic Cola', 'Beverages', 250.00, null::date),
    ('Sparkling Water', 'Beverages', 180.00, null::date),
    ('Cold Brew Concentrate', 'Beverages', 950.00, null::date),
    ('Sea Salt Chips', 'Snacks', 320.00, null::date),
    ('Roasted Almonds', 'Snacks', 850.00, date '2026-06-01'),
    ('Dark Chocolate 70%', 'Snacks', 600.00, null::date),
    ('Basmati Rice 5kg', 'Pantry', 2400.00, null::date),
    ('Olive Oil 1L', 'Pantry', 1850.00, date '2026-06-01'),
    ('Hand Soap', 'Household', 420.00, null::date),
    ('Paper Towels 6pk', 'Household', 780.00, null::date)
),
catalog_ranked as (
  select
    p.*,
    row_number() over (order by product_name) as product_no,
    count(*) over () as product_count
  from catalog p
),
months as (
  select
    gs as month_no,
    (date '2025-12-01' + ((gs - 1) * interval '1 month'))::date as month_start
  from generate_series(1, 12) as gs
),
orders as (
  select
    o.org_id,
    m.month_no,
    n.order_no,
    format(
      'SO-%s-%s-%s',
      o.code,
      to_char(m.month_start, 'YYYYMM'),
      lpad(n.order_no::text, 2, '0')
    ) as order_id,
    (m.month_start + (n.order_no * 4) * interval '1 day')::date as order_date,
    c.customer_name,
    c.customer_email,
    c.customer_city
  from orgs o
  cross join months m
  cross join generate_series(1, 4) as n(order_no)
  join customers_ranked c
    on c.org_id = o.org_id
   and c.customer_no = (((m.month_no * 3) + n.order_no - 1) % c.customer_count) + 1
),
lines as (
  select
    o.*,
    k.line_no,
    (((o.month_no * 2) + (o.order_no * 3) + (k.line_no * 5)) % p.product_count) + 1 as product_no
  from orders o
  cross join generate_series(1, 2) as k(line_no)
  cross join (select count(*) as product_count from catalog) p
)
insert into staging.flat_sales (
  org_id, order_id, order_date,
  customer_name, customer_email, customer_city,
  product_name, product_category, unit_price, quantity
)
select
  l.org_id,
  l.order_id,
  l.order_date,
  l.customer_name,
  l.customer_email,
  l.customer_city,
  product.product_name,
  product.category,
  round(
    product.list_price *
      case
        when product.price_rise_from is not null and l.order_date >= product.price_rise_from then 1.10
        else 1.00
      end,
    2
  ),
  (((l.month_no + l.order_no + l.line_no) % 4) + 1)::text
from lines l
join catalog_ranked product on product.product_no = l.product_no;

-- Rows where the salesperson squashed several products into one cell. This is
-- the 1NF violation: one cell, two products, two quantities.
insert into staging.flat_sales (
  org_id, order_id, order_date,
  customer_name, customer_email, customer_city,
  product_name, product_category, unit_price, quantity
)
values
  ('org-demo-stockroom', 'SO-DEMO-MIX-202601', date '2026-01-18',
   'Ayesha Khan', 'ayesha.khan@example.com', 'Lahore',
   'Classic Cola, Sea Salt Chips', 'Mixed', null, '2, 1'),
  ('org-demo-stockroom', 'SO-DEMO-MIX-202603', date '2026-03-22',
   'Bilal Ahmed', 'bilal.ahmed@example.com', 'Karachi',
   'Dark Chocolate 70%, Roasted Almonds', 'Mixed', null, '3, 2'),
  ('org-northwind', 'SO-NW-MIX-202605', date '2026-05-09',
   'Emma Clarke', 'emma.clarke@northwind.example', 'Manchester',
   'Hand Soap, Paper Towels 6pk', 'Mixed', null, '4, 1'),
  ('org-harbor', 'SO-HBR-MIX-202609', date '2026-09-14',
   'Grace Lim', 'grace.lim@harbor.example', 'Singapore',
   'Sparkling Water, Classic Cola', 'Mixed', null, '6, 3');

-- A product sold exactly once, so the delete anomaly has something to lose.
insert into staging.flat_sales (
  org_id, order_id, order_date,
  customer_name, customer_email, customer_city,
  product_name, product_category, unit_price, quantity
)
values
  ('org-demo-stockroom', 'SO-DEMO-202607-09', date '2026-07-09',
   'Chen Wei', 'chen.wei@example.com', 'Islamabad',
   'Yuzu Sparkling Tea', 'Beverages', 720.00, '3');

-- Ayesha moved from Lahore to Islamabad in June 2026, but only the newer rows
-- were corrected by hand.
update staging.flat_sales
set customer_city = 'Islamabad'
where org_id = 'org-demo-stockroom'
  and lower(customer_email) = 'ayesha.khan@example.com'
  and order_date >= date '2026-06-01';

-- Bilal's city was retyped by hand in a different case for early 2026.
update staging.flat_sales
set customer_city = 'karachi'
where org_id = 'org-demo-stockroom'
  and lower(customer_email) = 'bilal.ahmed@example.com'
  and order_date < date '2026-03-01';
