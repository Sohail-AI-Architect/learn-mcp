-- Step 16: audit log (tenant-scoped, no secrets / no full personal data)
create table if not exists audit_log (
  id bigserial primary key,
  org_id text not null,
  user_id text not null,
  tool_name text not null,
  result text not null,
  created_at timestamptz not null default now(),
  meta jsonb not null default '{}'::jsonb
);

create index if not exists audit_log_org_created_idx on audit_log (org_id, created_at desc);

alter table audit_log enable row level security;
alter table audit_log force row level security;
drop policy if exists audit_log_tenant_isolation on audit_log;
create policy audit_log_tenant_isolation on audit_log
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
