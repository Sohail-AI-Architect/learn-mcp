https://learn-mcp-step-15.raziasohail1987.workers.dev/mcp

## Step 15 — Events

### What I built
- Copied `step-14-tasks/` into `step-15-events/` (kept Step 15 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-15`.
- Own resources (no reuse): D1 `learn-mcp-step-15-auth` (871e4cb7-0fbf-4185-8afe-d2f7091a175a, auth migrations applied local+remote), KV `learn-mcp-step-15-settings` (6b54a15f957249bb8e6754b2987c3872), Queues `learn-mcp-step-15-order-imports`+DLQ and `learn-mcp-step-15-events`+DLQ, Hyperdrive shared `39cf21d6029247718ce43502df836233` + dedicated `d0755d08e61d4f07b5c330c7a436f4c2` (caching disabled), Workflow `learn-mcp-step-15-sales-report`. Reused Neon `step-13` branch (br-twilight-fog-bijfp5jw) for prod+test due free-plan branch limit; step-15 uses its own D1/worker/queues/Hyperdrive and tenant-scoped RLS. (Freed old unused D1 step-05 and Hyperdrive step-10 pair for quota.)
- Events (transactional outbox): added `event_outbox`, `event_subscriptions`, `event_deliveries` (tenant-scoped RLS, migration `0014_events.sql`). `create_order` writes `order.created` (order_id, total, customer_name only) to outbox in the SAME DB transaction as the order/items; it also emits `sales.threshold_reached` (month,total,threshold) once per month/threshold when monthly total crosses 1000 (deduped by existing outbox row). After commit, events are enqueued to `EVENTS_QUEUE`; queue consumer delivers to same-company subscriptions, re-checks membership at delivery time, deletes inactive subscriptions, and ignores duplicates by unique (org_id,event_id,subscriber_user_id).
- Subscriptions: `subscribe_events` / `unsubscribe_events` tools store per-user subscriptions in UserState DO and in the tenant-scoped DB index; delivery fanout uses the tenant-scoped index and D1 membership re-check. `list_recent_events` is the fallback for clients without Events support.
- Tenant safety: every event carries tenant envelope (orgId/userId/requestId), outbox/delivery/subscription rows are RLS-scoped by org_id, and delivery never crosses companies.

### Proof / verification
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (6 files, 26 tests). `npm run test:db` PASS (fail 0; includes `tests-db/events.test.ts` proving cross-tenant isolation + duplicate delivery ignored).
- Deployed version `9f6aa66c-ddb1-4add-8118-e8c02e0032cd` to `https://learn-mcp-step-15.raziasohail1987.workers.dev` (events queue producer/consumer+DLQ active). Remote D1 auth migrations applied; Neon migrations applied. Demo users `alice.step15@example.com` / `bob.step15@example.com` (`<set-in-env-or-rotated-demo-password>`) seeded with org memberships.
- Live MCP check: unauthenticated POST `/mcp` initialize -> 401 with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-15.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 14 connector from Claude and ChatGPT, added Step 15 connector on Claude (`plugins/yours`, step-15 visible) and attempted add on ChatGPT (Step 14 uninstalled). Screenshots: `claude.png`, `chatgpt.png`.
- Events client support (per MCP extensions client support matrix / Step 15 note): Claude no Events support yet; ChatGPT webhook-only. The server keeps `list_recent_events` fallback and the rest of the server works.

### Reflection
- What I learned: I learned that events must describe real committed changes, so the transactional outbox + queue keeps announcements consistent and non-blocking.
- What was hard and how I got past it: The hard part was making delivery safe across tenants and retries; I fixed it by scoping every event row by org_id, carrying the tenant envelope, checking membership at delivery time, and deduping by event ID.
- What I will learn next on my own: Next I will learn Step 16 security hardening and prove the server resists the common MCP threats.
