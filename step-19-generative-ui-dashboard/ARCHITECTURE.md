# ARCHITECTURE.md — Step 19 (Stockroom MCP server)

This file states the server's boundaries. Changes must stay inside them. The architecture check (`scripts/check-architecture.sh`) enforces the rules it can search for in CI.

## Boundaries (rules)

1. **Tenant/DB boundary (single choke point).** Only `src/db.ts` (transaction + `set_config` for `app.tenant_id`) and `src/tenant.ts` (tenant resolution/helpers) may set tenant context / open tenant-scoped DB transactions. `src/seed.ts` may also set tenant context for local seeding. No other source file may call `set_config(...app.tenant_id...)` or set tenant context directly.
2. **Tools/resources/widgets do not import DB drivers.** Files under `src/` that define MCP tools/resources/prompts/widgets (`src/server.ts`, `src/ui.ts`, `src/skills.ts`, `src/user-state.ts`) must never import `pg` or `@neondatabase/*` directly. DB access goes through the tenant/db helpers.
3. **Tenant key/name helpers own naming.** KV keys and Durable Object names that include tenant/user identity are built only by helpers in `src/tenant.ts` (`tenantKey`, `tenantObjectName`, etc.). No other file may construct `org:<id>` identity keys ad hoc.
4. **No secrets in source logs/results.** Code must not `console.log` secrets/tokens/passwords. Audit/log metadata must be sanitized (see `src/security.ts`).
5. **No orgId/userId in tool input schemas.** Tool input schemas must not accept `orgId`/`userId`/`company_id` as caller-controlled identity; identity comes from the verified auth/tenant context.
6. **Dashboard composition is read-only and private.** `src/dashboard.ts` receives an already-pinned tenant transaction from `src/server.ts`; it may read business rows but never opens, commits or rolls back a transaction, and every dashboard it returns carries `cacheScope: "private"`. Intent-to-block choices come from `INTENT_PLAN`, which the tests and the eval prompts both read.

## What the check cannot catch
- Semantic authorization mistakes (a missing role check) — covered by tests.
- Data leaks through wrong SQL logic when RLS/tenant helpers are used — covered by RLS/isolation tests.
- Runtime-only issues (Cloudflare bindings, network, model behavior) — covered by integration/evals/manual passes.
- Rules that require understanding intent (e.g. “this log is sensitive”) beyond simple pattern searches.

## Change rule
An agent may propose a rule change, but never change a rule and the code it governs in one commit.
