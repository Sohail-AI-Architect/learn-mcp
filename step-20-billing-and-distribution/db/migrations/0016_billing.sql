-- 0016_billing.sql — plans, Stripe checkout session records, webhook idempotency.
-- RLS is forced on every table. The webhook has no signed-in user, so it uses a
-- narrow SECURITY DEFINER lookup (returns only org_id for a known session id)
-- and then sets app.tenant_id via the normal forTenant/set_config path.

create table if not exists company_plans (
  org_id text primary key,
  plan text not null default 'free' check (plan in ('free','pro','team')),
  status text not null default 'active' check (status in ('active','past_due','canceled','incomplete')),
  stripe_customer_id text,
  stripe_subscription_id text,
  current_period_end timestamptz,
  last_event_created bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists billing_checkout_sessions (
  session_id text primary key,
  org_id text not null,
  plan text not null check (plan in ('free','pro','team')),
  status text not null default 'pending' check (status in ('pending','completed','expired')),
  stripe_event_created bigint not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists billing_events (
  event_id text primary key,
  org_id text not null,
  event_type text not null,
  stripe_created bigint not null default 0,
  processed_at timestamptz not null default now()
);

alter table company_plans enable row level security;
alter table company_plans force row level security;
drop policy if exists company_plans_tenant on company_plans;
create policy company_plans_tenant on company_plans
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table billing_checkout_sessions enable row level security;
alter table billing_checkout_sessions force row level security;
drop policy if exists billing_checkout_sessions_tenant on billing_checkout_sessions;
create policy billing_checkout_sessions_tenant on billing_checkout_sessions
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table billing_events enable row level security;
alter table billing_events force row level security;
drop policy if exists billing_events_tenant on billing_events;
create policy billing_events_tenant on billing_events
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- Narrow lookup for webhooks (no user session). Returns ONLY org_id for a session.
create or replace function billing_org_for_session(p_session_id text)
returns text
language sql
security definer
set search_path = public
as $$
  select org_id from billing_checkout_sessions where session_id = p_session_id limit 1;
$$;

revoke all on function billing_org_for_session(text) from public;
grant execute on function billing_org_for_session(text) to learn_mcp_connector;

grant select, insert, update, delete on company_plans, billing_checkout_sessions, billing_events to learn_mcp_connector;
revoke truncate on company_plans, billing_checkout_sessions, billing_events from learn_mcp_connector;
revoke truncate on company_plans, billing_checkout_sessions, billing_events from neondb_owner;
