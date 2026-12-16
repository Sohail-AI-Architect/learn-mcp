-- 0010: Per-company playbook settings for Skills over MCP (Step 10)
--
-- Plain data only (never instructions). Rendered into the company-playbook skill
-- as quoted data under a clear heading. Protected by RLS like every other tenant
-- table. One row per company; missing row means "no playbook settings yet".

create table if not exists public.company_playbook (
  org_id text primary key,
  sales_target text not null default '',
  product_terms text not null default '',
  signoff_steps text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.company_playbook enable row level security;
alter table public.company_playbook force row level security;
drop policy if exists company_playbook_tenant_isolation on public.company_playbook;
create policy company_playbook_tenant_isolation on public.company_playbook
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

grant select, insert, update, delete on public.company_playbook to learn_mcp_connector;
revoke truncate on public.company_playbook from learn_mcp_connector;
