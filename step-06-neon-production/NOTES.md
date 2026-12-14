Live `/mcp` URL: https://learn-mcp-step-06.raziasohail1987.workers.dev/mcp

# Step 06 — Production Data Tools on Neon: notes

## What this step runs on

| Piece | Value |
| --- | --- |
| Worker | `learn-mcp-step-06` (https://learn-mcp-step-06.raziasohail1987.workers.dev) |
| MCP endpoint | `https://learn-mcp-step-06.raziasohail1987.workers.dev/mcp` |
| Auth database | D1 `learn-mcp-step-06-auth` (`b7a6eb18-68fc-4113-93f3-44289dd01a02`, APAC) |
| Business database | Neon project `learn-mcp-step-05` (`aged-bonus-50559677`, `aws-ap-southeast-1`, Postgres 18) |
| Branches | `step-06` (production, `br-cold-lake-bisejl8u`), `step-06-dev` (local, `br-lively-shadow-bixq9qw6`), `step-06-test` (tests, `br-little-truth-biy4zi9b`) |
| Hyperdrive (prod) | `learn-mcp-step-06-prod` (`7b65e185bbcf41b99d14515ba88be0f5`) → step-06 prod branch, user `learn_mcp_connector`, `caching.disabled: true` |
| Hyperdrive (dev) | `learn-mcp-step-06-dev` (`ae18187f345f417a9f59fbd72e77bb57`) → step-06-dev branch, user `learn_mcp_connector`, `caching.disabled: true` |
| Driver | `pg` (one `Client` per tool call, closed in `finally`) |

Step 05's Worker, D1, Neon branches and secrets are untouched.

## Hyperdrive (pooling) and why caching is off

The Worker binds `HYPERDRIVE` to the prod config (`cloudflare.config.ts`, config ID only — no password in config). The handler passes `env.HYPERDRIVE.connectionString` into per-request context, so tool code never sees a connection string. Locally `cf dev` uses the gitignored `.env` `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` (dev branch, connector role). Hyperdrive pools Postgres connections for many short Worker requests instead of opening a fresh connection per request.

Query caching is **disabled** on both configs (`caching: { disabled: true }`). A cache keyed on query text alone does not know the per-transaction `app.tenant_id`, so a cached result could hand one company another company's rows (book lesson 19.9). Confirmed via `cf hyperdrive get 7b65e185bbcf41b99d14515ba88be0f5` (prod): origin `ep-weathered-smoke-bi3n3x44.../neondb`, user `learn_mcp_connector`, caching disabled.

## Two roles (least privilege)

`learn_mcp_connector` is created in SQL (`db/migrations/0006_connector_role.sql`) as `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS` (not in the Neon console/API, which would add `neon_superuser`/`BYPASSRLS`). It gets only SELECT/INSERT/UPDATE/DELETE on the 5 business tables, USAGE+SELECT on public sequences, SELECT on staging, and no CREATE, no TRUNCATE, no `schema_migrations` access. `neondb_owner` runs migrations/seeds/schema tests (DDL). The connector password is set per-branch by `scripts/set-role-password.ts` from the gitignored `CONNECTOR_DB_PASSWORD` (never in a migration).

Prod verification (owner query, `step-06` branch): `learn_mcp_connector` `rolbypassrls=false, rolsuper=false`; TRUNCATE on `public.orders` is `false` for both connector and owner; RLS policies present as `tenant_isolation` (`FOR ALL`, roles `{public}`) on public/staging tables.

## Row-level security (RLS) and `forTenant`

`db/migrations/0007_rls.sql` enables and **FORCES** RLS on every business/staging table with `org_id` (`categories,customers,products,orders,order_items` and the staging tables). A single policy per table, `FOR ALL` roles/commands: `USING (org_id = current_setting('app.tenant_id', true))` and `WITH CHECK (org_id = current_setting('app.tenant_id', true))`. `current_setting(..., true)` returns NULL when unset, so the comparison fails closed (no rows / insert refused).

`src/db.ts` exports `forTenant(client, { orgId }, fn)`: it opens a transaction, runs `select set_config('app.tenant_id', $1, true)` (transaction-local, from the verified token's org), runs the work, then commits (rollback on error). **100% of Postgres MCP tool calls** go through `withBusinessDb -> forTenant` (D1 member list is the only non-Postgres tool). `scripts/seed*.ts` and `ensureSeed` also set the tenant.

19.10 gaps closed: TRUNCATE revoked from connector and owner; migration asserts no `SECURITY DEFINER` function executable by connector and no non-`security_invoker`/materialized view readable by connector; errors are sanitized (no raw SQL/row payloads); missing vs cross-tenant returns the identical "not found" message.

## Production tools

- `list_orders` (read-only): filters (`status`, `customer_id`, `date_from`, `date_to`) + opaque cursor pagination (default 10, max 50), deterministic `ordered_at desc, order_id desc`, returns `nextCursor`/`hasMore`.
- `get_sales_summary` (read-only): order count, revenue, average order value, by-status breakdown, top products (optional date range), tenant-scoped.
- `create_order` (transactional, `readOnlyHint:false, destructiveHint:false, idempotentHint:false`): strict Zod validation; verifies customer/products exist in-tenant (identical not-found for missing/cross-tenant); copies current `list_price` into `order_items.unit_price`; inserts order+items in one `forTenant` transaction.
- `describe_schema` / `answer_business_question` / `compare_designs` updated to run through `forTenant`.

## Data matrix and the planted-bug / query-level check

`tests-db/rls.test.ts` seeds two orgs (`org-a`, `org-b`) and proves (as `learn_mcp_connector` + `forTenant(orgA)`) zero `org-b` rows across every business table and across the tool-shaped operations (`list_orders` query, `get_sales_summary` totals, `answer_business_question`, and `create_order` cross-tenant `customer_id`/`product_id` both fail closed with identical "not found"). It also proves a connector with no `set_config` fails closed (0 rows, insert denied).

Three planted-bug scenarios (README 19.10/19.12): (1) a permissive `WITH CHECK (true)` policy allows a cross-tenant write — the matrix catches it because the row lands in the wrong org's partition (and real tables have no `WITH CHECK true`); (2) a query outside `forTenant` (no tenant set) fails closed (no rows) — caught; (3) a query missing an `org_id` predicate is *masked by RLS* (it still returns only the current tenant's rows) so the data matrix cannot see a leak — but the **static query-level check** catches it by asserting every SELECT from a business table in `src/sales.ts`/`src/server.ts` includes an `org_id` filter.

## Verification (local)

- `npm run typecheck`: PASS.
- `npm test`: 2 files, 12 tests PASS.
- `npm run test:db`: **41 tests, 41 PASS, 0 fail** (role, schema, db.integration, tools, rls).
- `db:migrate:prod` applied `0007_rls.sql` to `step-06` (prod); prod connector/RLS/FORCE RLS/TRUNCATE verified as above.
- Live probe (connector, prod branch, same origin as Hyperdrive): `list_orders` returned 3 real orders, `get_sales_summary` returned `order_count=51, revenue=220265`, `create_order` created a pending order (end-to-end through `forTenant`).
- Live MCP: unauthenticated POST `/mcp` → `401` with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-06.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; `GET /.well-known/oauth-protected-resource/mcp` → `200`.

## Deployment / Hyperdrive proof

Worker `learn-mcp-step-06` deployed (Version `177fa797-4a6f-4adc-8496-8dfd3c64aefb`) with bindings: D1 `DB` (`b7a6eb18-...`), Hyperdrive `HYPERDRIVE` (`7b65e185...`, prod, caching disabled), `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET` (secret). Hyperdrive prod config confirmed pointing at `ep-weathered-smoke-bi3n3x44.../neondb` as `learn_mcp_connector` with caching disabled.

## Screenshots

- `claude.png` — captured (real PNG, 504x567): Claude connected to the live `/mcp` with the `learn-mcp-step-06` connector (OAuth DCR fixed; sign-in/consent completed), showing the Step 06 tool session.
- `chatgpt.png` — captured (real PNG, 813x567): ChatGPT connected to `learn-mcp-step-06` (OAuth connected as `razia.step06@example.com`) and ran the Step 06 sales prompt showing tool results.

What I learned: Row-level security is the database's backstop (USING/WITH CHECK + FORCE RLS + a transaction-local tenant GUC) but it only works when the tenant is set per transaction and Hyperdrive caching is off.
What was hard & how I got past it: FORCE RLS broke owner-side tests/seeding, so I routed seeding through tenant-scoped transactions and made the RLS tests prove isolation plus the planted-bug/query-check cases.
What I will learn next on my own: How to run a real live OAuth MCP probe against the deployed worker and confirm Hyperdrive query metrics in Cloudflare for the production config.
