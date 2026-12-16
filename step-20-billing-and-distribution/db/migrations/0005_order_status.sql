-- 0005_order_status.sql
--
-- Where does an order's status belong? On the order. It is one fact about one
-- order, it changes for that order alone, and nothing else in the schema
-- determines it, so 3NF puts it on `orders` rather than in a table of its own.
-- (A full status *history* would be a second table, one row per change, with
-- the time of the change; this step only needs the current status.)
--
-- The CHECK lists the statuses the business actually uses, so an import script
-- cannot invent "deliverd" or "done". The default covers new orders until a
-- payment flow moves them on.

alter table orders
  add column status text not null default 'paid'
  constraint orders_status_known
    check (status in ('pending', 'paid', 'shipped', 'delivered', 'cancelled'));

-- Spread the demo year across the statuses deterministically (md5 of the key),
-- so every learner sees the same breakdown and the tool output is reproducible.
update orders o
set status = (array['paid', 'shipped', 'delivered', 'pending', 'cancelled'])[
  1 + ((('x' || substr(md5(o.org_id || ':' || o.order_id), 1, 8))::bit(32)::bigint) % 5)::int
];

-- "Orders by status this quarter" always filters by company first.
create index orders_status_idx on orders (org_id, status);
