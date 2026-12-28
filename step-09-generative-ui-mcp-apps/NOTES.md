https://learn-mcp-step-09.raziasohail1987.workers.dev/mcp

## What this step adds
- Added three portable MCP Apps widgets (standard `@modelcontextprotocol/ext-apps` only, no `window.openai` / no client-specific paths):
  - `OrdersTable` (`ui://stockroom/orders-table.html`) linked to `list_orders` (`registerAppTool`, `_meta.ui.resourceUri`). Shows tenant orders (order, date, customer, status, items, total) with loading/empty/error states and a "Load more orders" button that calls `list_orders` through the host app bridge (`app.callServerTool`) with the next cursor.
  - `SalesChart` (`ui://stockroom/sales-chart.html`) linked to `get_sales_summary`. Renders revenue/orders/average KPIs plus orders-by-status and top-products-by-revenue bars from structured content.
  - `OrderForm` (`ui://stockroom/order-form.html`) linked to `open_order_form` (read-only tool that returns tenant-scoped customers/products for the form). The form's "Create order" button calls `create_order` through the host app bridge (no direct `/mcp` fetch, no token in the widget) and shows clear success/error feedback.
- Widget bundles are self-contained single-file HTML (`widgets/dist/*.html`, built by `scripts/build-widgets.mjs` with esbuild; `npm run build:widgets` + pre-scripts) with React + ext-apps bundled in (no external CDN runtime deps). The worker serves them as `ui://` MCP resources with `text/html;profile=mcp-app` and `prefersBorder: true`.
- Every widget tool returns both `structuredContent` and a short text summary fallback (non-UI clients still get text). Server-side tenant/role checks remain enforced; no tool accepts `org_id`/`user_id`. `open_order_form` is read-only and tenant-scoped; `create_order` remains the authenticated, role/tenant-checked write tool.

## Verification (local)
- `npm run build:widgets` OK (orders-table/sales-chart/order-form self-contained bundles).
- `npm run typecheck` PASS (`cf workers types && tsc && tsc -p tsconfig.widgets.json`).
- `npm test` PASS (4 test files, 19 tests) — includes `tests/widgets.test.ts` (ui:// resource registration, tool-to-UI metadata linkage, self-contained MCP App HTML, no external script/CDN, structured output declared) and updated tool-inventory assertions.
- `npm run test:db` PASS (schema 16/16, tools 8/8, search 6/6) against Neon step-09-test branches (shared + dedicated) with connector role / RLS.

## Live deploy / proof
- Deployed Worker: `learn-mcp-step-09` -> `https://learn-mcp-step-09.raziasohail1987.workers.dev` (compatibility date 2026-12-15, own D1 `learn-mcp-step-09-auth` e5a6913c…, KV `learn-mcp-step-09-settings` 624228bd…, Hyperdrive shared 4894744b… + dedicated 2d49a5ce… caching disabled, Neon branches step-09/step-09-dev/step-09-test each with `neondb` + `stockroom_enterprise`).
- Remote D1 auth migrations applied; prod demo users seeded/confirmed: `alice.step09@example.com` / `<set-in-env-or-rotated-demo-password>` (Acme / `org_acme_shared`, owner) and `bob.step09@example.com` / `<set-in-env-or-rotated-demo-password>` (Enterprise / `org_enterprise_dedicated`, owner). Demo business data seeded into both prod DBs.
- Live checks: unauthenticated `POST /mcp` = `401` + `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`; `GET /.well-known/oauth-protected-resource/mcp` = `200`.
- Claude (built-in browser pane): removed old step-08 connector, connected `learn-mcp-step-09` (`/mcp`) as Alice (Acme), allowed `list_orders`, prompted "Show me our recent orders in a table" — Orders Table widget rendered (interactive iframe, tenant orders, Load more). Screenshot: `claude.png`.
- ChatGPT (built-in browser pane): no step-08 connector present; added/connected `learn-mcp-step-09` as Bob (Enterprise, signed in as `bob.step09@example.com`), prompted "@learn-mcp-step-09b Show our orders table..." — Orders Table widget rendered (interactive iframe) and returned Enterprise-scoped orders (SO-1001/1002, Enterprise Customer 1/2). Screenshot: `chatgpt.png`.

## Portability / tenant notes
- Same server + same widget bundles for Claude and ChatGPT; only standard MCP Apps `ui://` resource + `registerAppTool` `_meta.ui.resourceUri` + host bridge (`callServerTool`) APIs used.
- Tenant identity comes only from the verified session/token (`resolveTenant`); widgets never send org/user ids and never call `/mcp` directly. Enterprise (Bob) results stayed in Enterprise scope on ChatGPT; Acme (Alice) in Claude.

## Reflection
- What I learned: I learned that MCP Apps widgets stay portable when the server returns structured data + a text fallback and the widget uses only the standard host bridge.
- What was hard and how I got past it: The hardest part was keeping the widget bundle self-contained and making the OAuth/connect flow finish cleanly in the browser pane; I fixed it by bundling with esbuild and redoing the stuck ChatGPT connect as Bob.
- What I will learn next on my own: Next I will add a small widget-side smoke check and tighten the form UX (prefilled defaults/validation hints) before Step 10.
