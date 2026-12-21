https://learn-mcp-step-19.raziasohail1987.workers.dev/mcp

## Step 19 — Generative UI Dashboard (intent-driven MCP Apps)

### What I built
- Copied `step-18-deploy-and-test/` into `step-19-generative-ui-dashboard/` (kept Step 19 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-19`.
- Own resources (no reuse): D1 `learn-mcp-step-19-auth` (544b0dd5-fd29-46dd-b968-64204a0ff47c, auth migrations applied local+remote), KV `learn-mcp-step-19-settings` (dad101b38b1b4f7b8b3be80da0ba74ad), Queues `learn-mcp-step-19-order-imports`+DLQ and `learn-mcp-step-19-events`+DLQ, Hyperdrive shared `693cddadc11e4d109328da3f7a7f2242` + dedicated `543c7c7a7f92422587b621306e306059` (caching disabled), Workflow `learn-mcp-step-19-sales-report`. Reused Neon `step-13` branch (br-twilight-fog-bijfp5jw) for prod+test due free-plan branch limit; step-19 uses its own D1/worker/queues/Hyperdrive and tenant-scoped RLS. (Freed unused step-14 D1 and step-14 Hyperdrive pair for quota; step-14 queues remained bound to step-14 worker and were not deleted.)
- Implemented the generative UI dashboard: `show_sales_dashboard` tool (intent enum + period/status/category/customer/limit filters, strict Zod output, `_meta.ui.resourceUri` to the dashboard widget, private cache scope). `src/dashboard.ts` maps intents to composable block plans (`INTENT_PLAN`) and builds real tenant-scoped data blocks (KPI, bar chart, table, order form, report, notice) with drill/filter/period resolution. `widgets/dashboard.tsx` renders blocks and uses the MCP Apps bridge (`app.callServerTool` for refresh/drill/create order, `app.updateModelContext`, `app.sendMessage`) with text rendered as React text nodes (no `dangerouslySetInnerHTML`). Added `evals/dashboard-prompts.ts` (20 prompt contract cases) + `scripts/run-dashboard-evals.ts` (`npm run eval:dashboard`).

### Proof / verification
- `npm run build:widgets` PASS (dashboard 890 KB). `npm run typecheck` PASS. `npm test` PASS (8 files, 44 tests). `npm run test:db` PASS (59 tests, fail 0). `bash scripts/check-architecture.sh` PASS. `npm run eval:dashboard` PASS (20/20 contract cases). `npm run smoke:production` PASS.
- Deployed version `ce99f3f4-06e4-4df3-9cf6-297fa61dfca1` to `https://learn-mcp-step-19.raziasohail1987.workers.dev` (mode production). Remote D1/Neon migrations applied. Demo users `alice.step19@example.com` / `bob.step19@example.com` (`<set-in-env-or-rotated-demo-password>`) seeded with org memberships; shared org demo data seeded.
- Live MCP check: POST `/mcp` initialize -> 401 with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-19.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 18 connector from Claude and ChatGPT before adding Step 19. ChatGPT connected to Step 19 and displayed two different intent-driven dashboards (customers, then cities). Claude connector was registered to the Step 19 MCP URL in the plugins UI (OAuth connect flow in-pane was flaky). Screenshots: `claude.png`, `chatgpt.png`.

### Reflection
- I learned that generative UI works best when the server chooses a small, honest block plan from intent and real data, while the widget stays a reusable renderer instead of a hard-coded screen.
- The hard part was keeping the dashboard interactive (drill-down/filter/refresh/create-order) without breaking tenant boundaries or private cache rules; I solved it by building dashboards through tenant-pinned DB helpers and returning `cacheScope: "private"`.
- Next I will learn Step 20 billing and distribution so the same safe MCP product can be packaged with plans, limits, and a listing-ready surface.
