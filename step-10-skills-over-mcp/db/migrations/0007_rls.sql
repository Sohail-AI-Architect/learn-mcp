-- 0007: row-level security on every business table (step 06).
--
-- The connector role (learn_mcp_connector, NOBYPASSRLS) is the one the Worker
-- uses. Row-level security is the database's own guard: even a buggy query can
-- only see/write rows whose org_id matches the tenant set for the transaction.
--
-- Rules (book lessons 19.8-19.10):
--   * ENABLE + FORCE RLS: FORCE makes the policies apply to the table owner too,
--     so no role we connect as can skip them by accident.
--   * One policy per table, FOR ALL roles, FOR ALL commands.
--   * USING filters which existing rows are visible (SELECT/UPDATE/DELETE).
--   * WITH CHECK filters which rows may be written (INSERT/UPDATE).
--   * Both compare org_id to current_setting('app.tenant_id', true): the TRUE
--     makes a missing setting return NULL (not an error), so the comparison is
--     never true and the query fails closed (no rows / insert refused).
--   * The tenant is set per transaction by forTenant() with
--     set_config('app.tenant_id', $1, true) — local to the transaction, so a
--     pooled connection never carries a company into the next request.

-- ---------------------------------------------------------------------------
-- 1. order_items already carries org_id (added in 0002/0004). Make sure it is
--    indexed for the RLS filter and for tenant-scoped joins.
-- ---------------------------------------------------------------------------
create index if not exists order_items_org_id_idx on public.order_items (org_id);
create index if not exists orders_org_id_ordered_at_idx on public.orders (org_id, ordered_at desc, order_id desc);
create index if not exists customers_org_id_name_idx on public.customers (org_id, name);
create index if not exists products_org_id_name_idx on public.products (org_id, name);

-- ---------------------------------------------------------------------------
-- 2. Enable + FORCE RLS on every business table (public) and the staging tables
--    that hold business rows (they carry org_id). schema_migrations is NOT
--    business data and stays unprotected but is already unreachable by the
--    connector.
-- ---------------------------------------------------------------------------
alter table public.categories   enable row level security;
alter table public.customers    enable row level security;
alter table public.products     enable row level security;
alter table public.orders       enable row level security;
alter table public.order_items  enable row level security;

alter table public.categories   force row level security;
alter table public.customers    force row level security;
alter table public.products     force row level security;
alter table public.orders       force row level security;
alter table public.order_items  force row level security;

alter table staging.flat_sales     enable row level security;
alter table staging.sales_1nf      enable row level security;
alter table staging.customers_2nf  enable row level security;
alter table staging.products_2nf   enable row level security;
alter table staging.orders_2nf     enable row level security;
alter table staging.order_items_2nf enable row level security;

alter table staging.flat_sales     force row level security;
alter table staging.sales_1nf      force row level security;
alter table staging.customers_2nf  force row level security;
alter table staging.products_2nf   force row level security;
alter table staging.orders_2nf     force row level security;
alter table staging.order_items_2nf force row level security;

-- ---------------------------------------------------------------------------
-- 3. Policies: FOR ALL roles, FOR ALL commands, fail closed.
-- ---------------------------------------------------------------------------
drop policy if exists tenant_isolation on public.categories;
create policy tenant_isolation on public.categories
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on public.customers;
create policy tenant_isolation on public.customers
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on public.products;
create policy tenant_isolation on public.products
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on public.orders;
create policy tenant_isolation on public.orders
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on public.order_items;
create policy tenant_isolation on public.order_items
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on staging.flat_sales;
create policy tenant_isolation on staging.flat_sales
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on staging.sales_1nf;
create policy tenant_isolation on staging.sales_1nf
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on staging.customers_2nf;
create policy tenant_isolation on staging.customers_2nf
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on staging.products_2nf;
create policy tenant_isolation on staging.products_2nf
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on staging.orders_2nf;
create policy tenant_isolation on staging.orders_2nf
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

drop policy if exists tenant_isolation on staging.order_items_2nf;
create policy tenant_isolation on staging.order_items_2nf
  for all
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- ---------------------------------------------------------------------------
-- 4. TRUNCATE is not governed by RLS. Revoke it from both roles on every table.
-- ---------------------------------------------------------------------------
revoke truncate on public.categories, public.customers, public.products, public.orders, public.order_items from learn_mcp_connector;
revoke truncate on staging.flat_sales, staging.sales_1nf, staging.customers_2nf, staging.products_2nf, staging.orders_2nf, staging.order_items_2nf from learn_mcp_connector;
revoke truncate on public.categories, public.customers, public.products, public.orders, public.order_items from neondb_owner;
revoke truncate on staging.flat_sales, staging.sales_1nf, staging.customers_2nf, staging.products_2nf, staging.orders_2nf, staging.order_items_2nf from neondb_owner;

-- ---------------------------------------------------------------------------
-- 5. Defense-in-depth checks (fail the migration if a dangerous object exists).
-- ---------------------------------------------------------------------------
do $$
declare
  bad_view text;
  bad_fn text;
begin
  select string_agg(n.nspname || '.' || c.relname, ', ')
    into bad_view
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'staging')
      and c.relkind in ('v', 'm')
      and has_table_privilege('learn_mcp_connector', c.oid, 'SELECT')
      and (
        c.relkind = 'm'
        or coalesce((select array_to_string(reloptions, ',') from pg_class c2 where c2.oid = c.oid), '') not like '%security_invoker=true%'
      );
  if bad_view is not null then
    raise exception 'Unsafe view/materialized view readable by connector: %', bad_view;
  end if;

  select string_agg(n.nspname || '.' || p.proname, ', ')
    into bad_fn
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'staging')
      and p.prosecdef
      and has_function_privilege('learn_mcp_connector', p.oid, 'EXECUTE');
  if bad_fn is not null then
    raise exception 'SECURITY DEFINER function executable by connector: %', bad_fn;
  end if;
end
$$;
