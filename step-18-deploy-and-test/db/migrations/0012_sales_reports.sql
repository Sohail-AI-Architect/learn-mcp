-- Step 13: durable sales report workflow runs (tenant-scoped).
-- One row per workflow run; status/current_step updated by the Workflow steps.
-- RLS ensures a company only sees its own reports.

create table if not exists sales_reports (
  org_id text not null,
  report_id text not null,
  requested_by text not null,
  year integer not null check (year >= 2000 and year <= 2100),
  status text not null check (status in ('queued','running','waiting_approval','approved','publishing','completed','refused','failed')),
  current_step text,
  report_json jsonb,
  summary_text text,
  error_text text,
  approved_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (org_id, report_id)
);

create index if not exists sales_reports_org_created_idx
  on sales_reports (org_id, created_at desc);

alter table sales_reports enable row level security;
alter table sales_reports force row level security;
drop policy if exists tenant_isolation on sales_reports;
create policy tenant_isolation on sales_reports
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

grant select, insert, update, delete on sales_reports to learn_mcp_connector;
