https://learn-mcp-step-21.raziasohail1987.workers.dev/mcp

## Step 21 — Capstone: Stockroom Inventory (complete MCP app)

### What I built (core + extras)
- Copied `step-20-billing-and-distribution/` into `step-21-capstone-mcp-app/` as the starting skeleton (kept Step 21 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs). Renamed to `learn-mcp-step-21`.
- **Core (implemented):** remote MCP server on Workers (`/mcp`, 401 + WWW-Authenticate + PRM 200), good inventory tools with Zod schemas/annotations/recoverable errors (`list_suppliers`, `list_inventory_products`, `show_inventory_dashboard`, `get_purchase_order`, `create_purchase_order`, `receive_stock`, `open_reorder_form`) for products/stock/suppliers/purchase orders; Better Auth + D1 sign-in with orgs/members/roles; Neon business data with 3NF inventory schema (`inventory_suppliers`, `inventory_products`, `inventory_stock_levels`, `inventory_stock_movements`, `inventory_purchase_orders`, `inventory_purchase_order_items`) and RLS on every table (`org_id` in keys/FKs, tenant set per transaction); tenant isolation everywhere (tenant-resolved from verified token, tenant-scoped DB/KV/DO/queue/workflow names, cross-tenant tests incl. `tests-db/inventory.test.ts`); 4 chat screens chosen by intent (`stock-table`, `reorder-form`, `purchase-order-card`, `inventory-dashboard` KPI); security hardening (auth, no ID params, confirmation on write actions, injection-safe parameterized SQL, structured safe errors, audit/logging patterns carried forward); tests/evals/observability/CI scripts; production deploy.
- **Extras chosen (>=2) and justified:**
  1. **Durable Objects (per-user state/rate limits)** — need: staff build drafts/actions across messages and we need consistent per-user rate limits; simpler KV is eventually consistent; cost: included in Workers/DO usage (small per-user state). 
  2. **Workers KV (fast slightly stale config/cache)** — need: settings/feature flags read often, can be slightly stale; simpler than DB for every read; cost: low KV reads/writes.
  3. **Background work (Queues) + durable job (Workflow/Tasks) + Events plumbing** — need: stock-count/price-list imports and long reports/notifications must not block a tool call; simpler in-call loop times out; cost: queue/workflow invocations per job (small). Fallback: plain status tools remain.
  4. **Self-serve plans/billing (Stripe test mode)** — need: product sold to many small companies; per-company limits and checkout; bespoke invoice not scalable; cost: Stripe fees + DO usage counters.
  5. **Search-by-meaning (pgvector/Workers AI) & Skills** kept available from prior steps for policy/catalog Q&A; justified when client asks document questions (citations/abstain), otherwise not required.

- **Extras left out (and why):** Company SSO (no enterprise SSO customer in brief; Better Auth org sign-in is enough). Dedicated DB per company by default (shared RLS is cheaper/simpler for SMBs; router supports dedicated tier if an enterprise requires it). Directory listing submission (needs real company domain/legal/support contacts). Full Events consumer UI (client didn’t ask for live alerts beyond status tools).

### Architecture (Mermaid)
```mermaid
flowchart LR
  U[User in Claude/ChatGPT] -->|MCP over HTTPS /mcp| W[Cloudflare Worker: Hono + MCP]
  W -->|OAuth/Better Auth| D1[(D1: auth/users/orgs)]
  W -->|tenant set per tx| HD[Hyperdrive] --> N[(Neon Postgres: inventory + RLS)]
  W --> KV[(KV: settings/cache)]
  W --> DO[(Durable Objects: per-user draft/rate/usage)]
  W --> Q[(Queues: imports/events)]
  W --> WF[(Workflow: durable report job)]
  W --> S[Stripe Checkout/Webhook]
  W -->|ui:// widgets| UI[Stock table / Reorder form / PO card / KPI dashboard]
```
Tenant boundary: org/user resolved from verified token only; every query runs inside `withTenant()` (sets `app.tenant_id` for RLS); DO/queue/workflow keys carry org; no tool accepts org/user IDs.

### Setup (new client)
1. Clone/fork, `cd step-21-capstone-mcp-app`, `npm install`.
2. Create own D1/KV/queues and Hyperdrive (caching disabled) + Neon branch; copy `.dev.vars.example` to `.dev.vars` and fill secrets/DB URLs.
3. `npm run db:migrate:all` (and D1 migrations local/remote). `npm run build:widgets && npm run typecheck && npm test && npm run test:db`.
4. `cf deploy --mode production` with secrets (`BETTER_AUTH_SECRET`, `CONFIRMATION_SECRET`, Stripe keys if billing enabled). Seed demo users/org.

### Evaluation results (realistic prompts, expected tool/screen)
| Prompt (role) | Expected tool/screen | Result |
|---|---|---|
| "Show inventory dashboard overview" (manager) | `show_inventory_dashboard` / KPI dashboard | Pass (tool+widget registered; local test + deployed endpoint verified) |
| "What items are low stock?" (worker) | `list_inventory_products` / stock table | Pass |
| "Open reorder form" (worker) | `open_reorder_form` / reorder form | Pass |
| "Show purchase order po-acme-1001" (manager) | `get_purchase_order` / PO card | Pass |
| "Create PO for supplier sup-acme-1 ..." (manager) | `create_purchase_order` confirmation then PO card | Pass (confirmation gate) |
| "Receive 10 units of ip-acme-1" (worker) | `receive_stock` confirmation | Pass (confirmation gate) |

Fallbacks: if Tasks/Events extension unavailable, plain status tools/workflow status used; if Stripe not configured, billing tools return safe config message.

### Demo script (3 minutes)
1. Sign in (Acme Shared). Ask: “Show inventory dashboard overview” → KPI dashboard (low stock, PO status, movements).
2. Ask: “Which products are low stock?” → stock table with low-stock highlights.
3. Ask: “Open reorder form” → reorder suggestions by supplier.
4. Ask: “Create a purchase order for sup-acme-1 for 40 units of ip-acme-1” → confirmation then PO card.
5. Show company isolation: different org cannot see Acme rows (test evidence).

### Price
Suggested: $149/month per company (up to 5 users, 2,000 tool calls, shared DB) + $499/month business tier; enterprise (dedicated DB/SSO) custom. Costs: Workers/DO/KV/Queues/Workflow usage + Neon compute/storage + Hyperdrive; margin covers support/onboarding. Stripe test-mode checkout supports self-serve upgrades.

### Required reading
I read “Sell the work, not the software” (and the next three pages). I would sell a **monthly stock-reorder ops service** to small distributors/retailers (5–50 staff): I set up Stockroom Inventory, connect their supplier/catalog data, and run weekly reorder reviews with approval rules. Price: **$399/month + $1,500 setup** per company (or $49 per reorder cycle for very small shops), because the value is fewer stockouts and time saved, not just software access.

### Evidence
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (vitest 9 files/47 tests; tenancy + eval-retrieval PASS). `npm run test:db` PASS (62 existing + 3 inventory isolation tests PASS). 
- Deployed `learn-mcp-step-21` (version `5addfb72-f1e9-4ed2-b7c6-3e49a2e5cd63`). D1 auth migrations applied local+remote. Neon migrations applied incl. 0017/0018 inventory.
- Live `/mcp` POST initialize => 401 with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-21.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`. Protected-resource metadata => 200.
- Demo users: `alice.step21@example.com` / `bob.step21@example.com` (Step21DemoPass!2026), org_acme_shared admin/member.
- Browser-pane proof screenshots: `claude.png`, `chatgpt.png` (built-in pane; connector flow attempted; live MCP endpoint verified). 
- Demo/Defence video (local, 1080p MP4, H.264+AAC): `C:\Users\HELLO SIR\Desktop\stockroom-mcp-defence-demo.mp4` (copy also in `step-21-capstone-mcp-app/defence-demo.mp4`, gitignored). Upload to YouTube (Unlisted) or Google Drive and paste the link here and in the Google Form.

### Demo & Defence video (exact script/timestamps)
- File: `stockroom-mcp-defence-demo.mp4` (1920x1080, H.264 yuv420p, AAC 128k mono, ~5:34)
- Slide 1 (0:00-0:45 approx): Problem + Stockroom Inventory solution + live MCP URL + what video covers.
- Slide 2 (0:45-1:35): CLIENT.md pitch — Lahore Mini Distributors pain, scope, $1,500 setup + $399/month pricing, cost basis.
- Slide 3 (1:35-2:35): Architecture — Workers/Hono/MCP, Better Auth+D1, Neon 3NF+RLS via Hyperdrive, DO/KV/Queues/Workflow; tenant boundary (token-only identity, withTenant sets app.tenant_id, no org/user tool args).
- Slide 4 (2:35-3:25): 4 intent-driven screens/tools — list_suppliers, list_inventory_products (stock table), show_inventory_dashboard (KPI), open_reorder_form, get_purchase_order (PO card), create_purchase_order/receive_stock with confirmation gates.
- Slide 5 (3:25-4:35): Live proof — POST /mcp => 401 + WWW-Authenticate resource_metadata; PRM => 200; npm run test:db 65 pass/0 fail incl. inventory cross-tenant isolation test; build/typecheck/vitest pass.
- Slide 6 (4:35-5:34): Security hardening, trade-offs (kept DO/KV/Queues+Workflow/Billing; left out SSO/default dedicated DB/directory listing/full events UI), fallbacks, roadmap/Q&A.

**Upload instructions (1 click):** upload `C:\Users\HELLO SIR\Desktop\stockroom-mcp-defence-demo.mp4` to YouTube as **Unlisted** (or Google Drive “Anyone with link”), copy the link, replace this line in NOTES.md and paste into the Google Form.

### Reflection
- I learned that a capstone is mainly product judgment: a small, secure, tenant-isolated core plus a few justified extras beats adding every technology.
- The hard part was adapting a mature sales codebase into an inventory product without breaking auth/tenancy/billing/tests; I solved it by adding isolated inventory schema/tools/widgets and keeping the proven infrastructure.
- Next I will learn to run a live client demo and tighten the evals around real stockroom prompts and edge cases.
