https://learn-mcp-step-12.raziasohail1987.workers.dev/mcp

## Step 12 — Queues (background bulk order import)

### What I built
- Copied `step-11-durable-objects/` into `step-12-queues/` (kept Step 11 README; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-12`.
- Own resources (no reuse): D1 `learn-mcp-step-12-auth` (9f3b2514-3a5e-497f-9b7b-9d9e9f37effa, auth migrations applied local+remote), KV `learn-mcp-step-12-settings` (86a9448323024f58b68c47e764208158), Neon branches `step-12` (br-bold-king-bis5kdqi) + `step-12-test` (br-curly-surf-birzgz48) from step-11, Hyperdrive shared `9f4d4010abbb4f7d9720b2b250d64077` + dedicated `f08302969271404583df16915009f03e` (caching disabled). Queue `learn-mcp-step-12-order-imports` + DLQ `learn-mcp-step-12-order-imports-dlq` (producer + consumer in same Worker).
- Added `order_imports` / `order_import_rows` migration (`0011_order_imports.sql`, tenant-scoped RLS) and applied to all DBs (`npm run db:migrate:all`).
- New tools: `bulk_import_orders` (validates CSV header/size, records import, splits into batches of 50, enqueues messages with tenant envelope {orgId,userId,requestId}, returns import_id) and `get_import_status` (tenant-scoped status/counts + sample failed rows). Consumer is idempotent by (org_id, import_id, row_number), re-checks DB role/membership before writing, records per-row failures (bad customer/product/quantity) and marks refused on member removal; DLQ consumer marks rows failed.
- Kept Step 11 Durable Object draft + per-user rate limit and all prior tools/skills.

### Proof / verification
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (6 files, 26 tests). `npm run test:db` PASS (47 pass, 0 fail) including new imports idempotency + member-removal/refusal + DLQ + tenant-isolation DB test.
- Deployed version `64d053e3-6bb1-4acc-a28d-570fc604600e` to `https://learn-mcp-step-12.raziasohail1987.workers.dev` (queue producer+consumer bindings active). Remote D1 auth migrations applied; prod tenants/playbooks seeded (Acme shared, Enterprise dedicated). Demo users `alice.step12@example.com` / `bob.step12@example.com` (password `<set-in-env-or-rotated-demo-password>`).
- Live MCP check: unauthenticated POST `/mcp` initialize -> 401 with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 11 connector, added Step 12 connector on Claude (`plugins/yours`, connector visible; connect showed flake) and on ChatGPT (Step 11 uninstalled, Step 12 added in settings). Screenshots: `claude.png`, `chatgpt.png`.

### Reflection
- What I learned: I learned that queue consumers must be idempotent and carry a tenant envelope, because retries/DLQ mean the same batch can arrive again.
- What was hard and how I got past it: The hard part was keeping tenant isolation and mid-import authority re-checks correct (member removed => refuse remaining rows) across async queue delivery; I fixed it with a DB membership/role re-check before writes and row-level idempotency keys.
- What I will learn next on my own: Next I will learn the next Step 13 workflow/orchestration pattern and prove a durable multi-step background flow end to end.
