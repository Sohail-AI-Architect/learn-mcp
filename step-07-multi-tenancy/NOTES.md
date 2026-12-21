https://learn-mcp-step-07.raziasohail1987.workers.dev/mcp

# Step 07 — Multi-tenant MCP servers and databases: notes

## What this step runs on

- Worker: `learn-mcp-step-07` (Cloudflare, cf/Vite build), deployed URL above.
- D1 (auth only): `learn-mcp-step-07-auth` (Better Auth tables). Auth migrations applied local + remote.
- KV: `learn-mcp-step-07-settings` bound as `SETTINGS_CACHE` for tenant-scoped company settings cache (`org:<orgId>:settings`), cleared on update.
- Neon (shared, default tier): branch `step-07` (prod), `step-07-dev`, `step-07-test` (project `aged-bonus-50559677`).
- Neon (dedicated enterprise tier): separate database `stockroom_enterprise` on the same step-07/dev/test branches (same migrations, different Hyperdrive binding).
- Hyperdrive (caching disabled on both): shared `403317d968c74010b2031bc21e42d3ac` (`HYPERDRIVE`), dedicated `a9b7ee5a251948baad33d0db57e698b9` (`HYPERDRIVE_DEDICATED`).
- Connector role: `learn_mcp_connector` (NOBYPASSRLS) used by runtime/connector paths; owner role used for migrations.

## Tenancy design (summary)

- Hybrid isolation (see `TENANCY.md`): shared schema + RLS for most companies; dedicated Neon database for the enterprise tier.
- One tenant context per request: `{ orgId, userId, role, tier, requestId }` resolved from the verified OAuth token only. Membership + current role are re-checked on every request (removed member / demoted admin loses access on next call). No tool accepts `org_id`/`user_id`.
- Router: `tenants` table maps org -> tier/binding; `withTenant()` picks shared vs dedicated Hyperdrive. Tools never know which tier they use.
- RLS: `ENABLE`+`FORCE` on all business tables (`0007`) and on `tenants`/`company_settings` (`0008`); tenant set per transaction with `set_config('app.tenant_id', $1, true)`. Fail-closed.
- Tenant helpers: `tenantKey(ctx,...)`, `tenantObjectName(ctx)`, `TenantEnvelope { orgId, userId, requestId }`.
- Settings: `get_company_settings` / admin-only `update_company_settings` (currency, fiscal_year_start, sales_threshold) in Neon RLS + KV cache (`tenantKey(ctx,"settings")`), cache invalidated on update.
- Membership: `list_my_companies` (reconnect-to-switch; no tool switches token company), admin-only `invite_member` / `remove_member` via D1 adapter inside tenant context; invitation acceptance only for signed-in user whose verified email matches; no email sent. Removed member loses access on next request.
- Migrations applied across every tenant DB (shared + dedicated, dev/test/prod) via `npm run db:migrate:all`.

## Demo tenants/users (prod)

- Acme Distributors (`org_acme_shared`, shared tier, HYPERDRIVE) — owner: `alice.step07@example.com` / `<set-in-env-or-rotated-demo-password>` (Alice also a member of Enterprise).
- Enterprise Retail (`org_enterprise_dedicated`, dedicated tier, HYPERDRIVE_DEDICATED) — owner: `bob.step07@example.com` / `<set-in-env-or-rotated-demo-password>`.
- Data seeded in the correct DB per tier (Acme in shared prod DB; Enterprise in dedicated prod DB; routing row in shared control-plane tenants table).

## Evidence / verification

- `npm run typecheck`: PASS.
- `npm test`: PASS (vitest, 3 files / 15 tests) including D1-backed tenancy tests (removed member denied next request, demoted admin loses admin power next request, non-member cannot resolve another company).
- `node --env-file=.dev.vars --test "test/tenancy/tenancy.test.ts"`: PASS (9/9) against real Neon shared+dedicated dev DBs (RLS isolation A!=B, guessed order ID blocked, WHERE-removed still blocked by RLS, dedicated routing isolation, missing tenant fails closed, no org_id/user_id tool inputs).
- `npm run test:db`: PASS (41/41) against step-07 dev/test DBs.
- Live checks: unauth `POST /mcp` -> 401 + `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-07.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; `GET /.well-known/oauth-protected-resource/mcp` -> 200.
- DB routing evidence: shared tenant routed to `HYPERDRIVE` (shared DB); enterprise tenant routed to `HYPERDRIVE_DEDICATED` (separate `stockroom_enterprise` DB), both caching disabled.

## Screenshots

- `claude.png` — pending capture (connect Claude to live `/mcp` as Acme/Enterprise demo users and show two companies seeing only their own data + cross-company request refused + member vs admin settings check).
- `chatgpt.png` — pending capture (same proof in ChatGPT).

What I learned: Multi-tenancy is an architecture, not a column — one resolved tenant context plus a router and RLS/FORCE RLS keep every surface (DB, KV keys, tools) scoped to the verified company.
What was hard & how I got past it: Making routing work across shared and dedicated databases while keeping tools tier-unaware; I centralized it in a tenant resolver + `withTenant()` router and proved isolation with real RLS tests on both DBs.
What I will learn next on my own: How to make per-company SSO (Better Auth SSO plugin) fully live for a real IdP and how to surface which physical DB a request used in observable logs safely.