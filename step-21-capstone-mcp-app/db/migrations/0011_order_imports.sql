-- Step 12: background bulk order imports (queue producer/consumer).
-- Tenant-scoped; RLS enforced. Idempotent row keys prevent duplicate orders on retry.

create table if not exists order_imports (
  org_id text not null,
  import_id text not null,
  user_id text not null,
  status text not null check (status in ('queued','processing','completed','completed_with_errors','refused','failed')),
  total_rows integer not null check (total_rows >= 0),
  processed_rows integer not null default 0 check (processed_rows >= 0),
  failed_rows integer not null default 0 check (failed_rows >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  note text,
  primary key (org_id, import_id)
);

create index if not exists order_imports_org_created_idx
  on order_imports (org_id, created_at desc);

create table if not exists order_import_rows (
  org_id text not null,
  import_id text not null,
  row_number integer not null check (row_number > 0),
  status text not null check (status in ('ok','failed')),
  order_id text,
  error text,
  created_at timestamptz not null default now(),
  primary key (org_id, import_id, row_number),
  foreign key (org_id, import_id) references order_imports (org_id, import_id) on delete cascade
);

create index if not exists order_import_rows_import_idx
  on order_import_rows (org_id, import_id, row_number);

alter table order_imports enable row level security;
alter table order_imports force row level security;
drop policy if exists tenant_isolation on order_imports;
create policy tenant_isolation on order_imports
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table order_import_rows enable row level security;
alter table order_import_rows force row level security;
drop policy if exists tenant_isolation on order_import_rows;
create policy tenant_isolation on order_import_rows
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

grant select, insert, update, delete on order_imports to learn_mcp_connector;
grant select, insert, update, delete on order_import_rows to learn_mcp_connector;
