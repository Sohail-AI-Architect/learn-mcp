-- 0008: Multi-tenancy control plane (Step 07)
--
-- tenants: maps each company to its isolation tier and database binding.
--   - shared: uses the shared Hyperdrive binding (HYPERDRIVE) + RLS in shared DB
--   - dedicated: uses a dedicated Hyperdrive binding (HYPERDRIVE_DEDICATED) + own DB
-- company_settings: per-company settings (cached in KV by the Worker).
--
-- Both tables carry org_id and are protected by RLS (fail-closed).

create table if not exists public.tenants (
  org_id text primary key,
  tier text not null default 'shared' check (tier in ('shared', 'dedicated')),
  database_binding text not null default 'HYPERDRIVE' check (database_binding in ('HYPERDRIVE', 'HYPERDRIVE_DEDICATED')),
  created_at timestamptz not null default now()
);

create table if not exists public.company_settings (
  org_id text primary key,
  currency text not null default 'USD',
  fiscal_year_start integer not null default 1 check (fiscal_year_start between 1 and 12),
  sales_threshold numeric(14,2) not null default 0 check (sales_threshold >= 0),
  updated_at timestamptz not null default now()
);

alter table public.tenants enable row level security;
alter table public.tenants force row level security;
drop policy if exists tenants_tenant_isolation on public.tenants;
create policy tenants_tenant_isolation on public.tenants
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table public.company_settings enable row level security;
alter table public.company_settings force row level security;
drop policy if exists company_settings_tenant_isolation on public.company_settings;
create policy company_settings_tenant_isolation on public.company_settings
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

grant select, insert, update, delete on public.tenants to learn_mcp_connector;
grant select, insert, update, delete on public.company_settings to learn_mcp_connector;
-- No TRUNCATE for connector (least privilege).
revoke truncate on public.tenants from learn_mcp_connector;
revoke truncate on public.company_settings from learn_mcp_connector;