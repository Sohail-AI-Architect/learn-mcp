-- Step 15: Events outbox + subscriptions (tenant-scoped, RLS)
create table if not exists event_outbox (
  org_id text not null,
  event_id text not null,
  event_type text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  published_at timestamptz null,
  primary key (org_id, event_id)
);

create index if not exists event_outbox_org_created_idx on event_outbox (org_id, created_at desc);
create index if not exists event_outbox_org_type_created_idx on event_outbox (org_id, event_type, created_at desc);

alter table event_outbox enable row level security;
alter table event_outbox force row level security;
drop policy if exists event_outbox_tenant_isolation on event_outbox;
create policy event_outbox_tenant_isolation on event_outbox
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

create table if not exists event_subscriptions (
  org_id text not null,
  user_id text not null,
  event_type text not null,
  created_at timestamptz not null default now(),
  primary key (org_id, user_id, event_type)
);

alter table event_subscriptions enable row level security;
alter table event_subscriptions force row level security;
drop policy if exists event_subscriptions_tenant_isolation on event_subscriptions;
create policy event_subscriptions_tenant_isolation on event_subscriptions
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

create table if not exists event_deliveries (
  org_id text not null,
  event_id text not null,
  subscriber_user_id text not null,
  delivered_at timestamptz not null default now(),
  status text not null default 'delivered',
  primary key (org_id, event_id, subscriber_user_id)
);

alter table event_deliveries enable row level security;
alter table event_deliveries force row level security;
drop policy if exists event_deliveries_tenant_isolation on event_deliveries;
create policy event_deliveries_tenant_isolation on event_deliveries
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
