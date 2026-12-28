https://learn-mcp-step-13.raziasohail1987.workers.dev/mcp

## Step 13 — Durable Jobs with Cloudflare Workflows

### What I built
- Copied `step-12-queues/` into `step-13-cloudflare-workflows/` (kept Step 13 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-13`.
- Own resources (no reuse): D1 `learn-mcp-step-13-auth` (a78aed7e-28d2-4337-9885-256f44600286, auth migrations applied local+remote), KV `learn-mcp-step-13-settings` (39cc24002521488885ca16f8bee4986f), Neon branch `step-13` (br-twilight-fog-bijfp5jw) from step-12 (used for prod+test due to free-plan branch limit; step-12 keeps its own branch), Hyperdrive shared `556f4b33c6314d74a5e0bcc1debbe195` + dedicated `bfb55e8113a2460caec3d500c1f39cd8` (caching disabled), Queues `learn-mcp-step-13-order-imports` + DLQ kept (step-owned). Workflow `learn-mcp-step-13-sales-report` (SalesReportWorkflow) exported+bound in same Worker.
- Added `sales_reports` migration (`0012_sales_reports.sql`, tenant-scoped RLS) and applied to all DBs (`npm run db:migrate:all`).
- New Workflow: `generate_sales_report` / `SalesReportWorkflow` with stable named steps `load-year-orders` (paged deterministic SQL read), `compute-summaries`, `save-report` (upsert/idempotent), `wait-for-approval` (`step.waitForEvent` report-approved, 24h timeout), `publish-report` (re-checks approver is still admin and starter is still member before publish; refuses with reason if not). Tenant envelope carried in params; all DB work runs through tenant router/RLS.
- New MCP tools: `start_sales_report` (returns run ID immediately), `get_report_status` (tenant-scoped status/step/error/summary), `approve_report` (admin/owner only; sends approval event). Kept Step 12 queue import tools/consumer.

### Proof / verification
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (6 files, 26 tests). `npm run test:db` PASS (50 pass, 0 fail) including workflow publish authority tests (demoted/removed approver refused, removed starter refused, authorized publish idempotent).
- Deployed version `e73213cd-6f89-4b92-b11e-ea1652e04033` to `https://learn-mcp-step-13.raziasohail1987.workers.dev` (workflow binding + queue producer/consumer/DLQ active). Remote D1 auth migrations applied; prod tenants/playbooks seeded (Acme shared, Enterprise dedicated). Demo users `alice.step13@example.com` / `bob.step13@example.com` (password `<set-in-env-or-rotated-demo-password>`).
- Live MCP check: unauthenticated POST `/mcp` initialize -> 401 with `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 12 connector, added Step 13 connector on Claude (`plugins/yours`, connector visible; connect flake) and on ChatGPT (Step 12 uninstalled, Step 13 added in settings). Screenshots: `claude.png`, `chatgpt.png`.

### Reflection
- What I learned: I learned that durable Workflows save each named step's result, so a retry/resume skips finished steps and waits (like approval) can pause without holding a request open.
- What was hard and how I got past it: The hard part was keeping authority checks correct at publish time and making steps idempotent; I fixed it by re-checking membership/role from D1 before publishing and by writing deterministic, upserted DB updates keyed by report/run ID.
- What I will learn next on my own: Next I will learn Step 14 MCP Tasks on top of durable work and prove task status/result handling end to end.
