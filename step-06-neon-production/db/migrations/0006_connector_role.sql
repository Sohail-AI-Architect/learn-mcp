-- 0006: the connector role the Worker uses at run time, and its grants.
--
-- Two roles, on purpose:
--   * neondb_owner runs migrations, seeds and the schema tests (DDL).
--   * learn_mcp_connector reads and writes business rows and nothing else:
--     no DDL, no TRUNCATE, and, most importantly, NOBYPASSRLS.
--
-- Why the role is created here and not in the Neon console or with the API:
-- a role made that way joins neon_superuser, which carries BYPASSRLS, and a role
-- that bypasses row-level security skips every policy in step 06. A role created
-- in SQL gets exactly the attributes written below.
--
-- The password is deliberately not in this file. scripts/set-role-password.ts
-- sets it from a git-ignored environment variable, so no secret is committed.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'learn_mcp_connector') then
    create role learn_mcp_connector
      login
      nosuperuser
      nocreatedb
      nocreaterole
      noinherit
      nobypassrls;
  end if;
end
$$;

-- The connector may use the two schemas the server reads, but not create in them.
grant usage on schema public to learn_mcp_connector;
grant usage on schema staging to learn_mcp_connector;
revoke create on schema public from learn_mcp_connector;
revoke create on schema staging from learn_mcp_connector;

-- Business tables: read and write rows (steps 04 to 06 of this server).
grant select, insert, update, delete
  on public.categories,
     public.customers,
     public.products,
     public.orders,
     public.order_items
  to learn_mcp_connector;

-- The staging tables are the messy spreadsheet kept for compare_designs. The
-- server only reads them, so the connector only gets SELECT.
grant select
  on staging.flat_sales,
     staging.sales_1nf,
     staging.customers_2nf,
     staging.products_2nf,
     staging.orders_2nf,
     staging.order_items_2nf
  to learn_mcp_connector;

-- Inserts into tables with serial or identity columns need the sequence.
grant usage, select on all sequences in schema public to learn_mcp_connector;

-- Anything the owner creates later (the widgets, imports and reports of the
-- next steps) is usable by the connector without another grant, and still
-- cannot be truncated or altered by it.
alter default privileges in schema public
  grant select, insert, update, delete on tables to learn_mcp_connector;
alter default privileges in schema public
  grant usage, select on sequences to learn_mcp_connector;
alter default privileges in schema staging
  grant select on tables to learn_mcp_connector;

-- The migration bookkeeping table is not business data, and TRUNCATE is never
-- granted: row-level security does not apply to TRUNCATE, so the right itself
-- is the guard.
revoke all on public.schema_migrations from learn_mcp_connector;
revoke truncate, references, trigger
  on all tables in schema public
  from learn_mcp_connector;
