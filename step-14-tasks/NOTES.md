https://learn-mcp-step-14.raziasohail1987.workers.dev/mcp

## Step 14 — Long-Running Work with Tasks

### What I built
- Copied `step-13-cloudflare-workflows/` into `step-14-tasks/` (kept Step 14 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-14`.
- Own resources (no reuse): D1 `learn-mcp-step-14-auth` (eaf0d751-0158-4a42-aed7-aacb8d36094c, auth migrations applied local+remote), KV `learn-mcp-step-14-settings` (c080ef210f7c441c94d8bb5fcdc24e04), Queues `learn-mcp-step-14-order-imports` + DLQ, Hyperdrive shared `767a9b0c151c48fe8faef998ea05b998` + dedicated `61d2029a77e2467082e2249f48eb258a` (caching disabled), Workflow `learn-mcp-step-14-sales-report` (SalesReportWorkflow) bound in same Worker. Reused Neon branch `step-13` (br-twilight-fog-bijfp5jw) for prod+test due free-plan branch limit; step-14 uses its own D1/worker/resources and tenant-scoped RLS on that branch.
- Kept Step 13 durable Workflow as the execution engine (`generate_sales_report` / `SalesReportWorkflow`) and exposed task-style MCP tools: `generate_sales_report` (returns task handle/report_id immediately), `get_report_status` (tenant-scoped status/step/error/summary), `approve_report` (admin/owner), `confirm_report` (input_required confirmation event; workflow re-checks confirmer is still a member), `cancel_report` (starter/admin only; terminates workflow; tenant-scoped). Added `task-status` MCP App widget (`ui://stockroom/task-status.html`) and wired `_meta.ui.resourceUri`.
- Workflow now supports `input_required` confirmation for large reports (waitForEvent `report-confirmed`, timeout) and records cancelled/refused/failed states. Authority checks at run time: publish re-checks approver still admin and starter still member; confirmation/cancel paths refuse removed/non-member users. Tenant envelope carried on every run; cross-tenant task IDs return not found/refused.
- Added DB migration `0013_report_task_statuses.sql` (task lifecycle statuses). Applied all D1/Neon migrations (`npm run db:migrate:all`).

### Proof / verification
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (6 files, 26 tests). `npm run test:db` PASS (fail 0; includes workflow authority + tenant-isolation task tests and import idempotency/DLQ tests).
- Deployed version `5e94e435-d2d2-49f9-9c92-900c7d501196` to `https://learn-mcp-step-14.raziasohail1987.workers.dev` (workflow + queue producer/consumer/DLQ active). Remote D1 auth migrations applied; prod tenants/playbooks present on shared Neon branch; demo users `alice.step14@example.com` / `bob.step14@example.com` (password `<set-in-env-or-rotated-demo-password>`) seeded with org memberships.
- Live MCP check: unauthenticated POST `/mcp` initialize -> 401 with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-14.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 13 connector from Claude and ChatGPT, added Step 14 connector on Claude (`plugins/yours`, step-14 visible) and attempted add on ChatGPT (Step 13 uninstalled). Screenshots: `claude.png`, `chatgpt.png`.

### Reflection
- What I learned: I learned that MCP Tasks are a standard face over durable work: the server returns a handle immediately while the real job runs in a Workflow with saved step state.
- What was hard and how I got past it: The hard part was making status/input_required/cancel/approval safe at run time; I fixed it by keeping tenant envelopes, tenant-scoped DB reads, and re-checking membership/role before confirmation publish/cancel actions.
- What I will learn next on my own: Next I will learn Step 15 events and how to notify clients safely about changes without leaking cross-tenant data.
