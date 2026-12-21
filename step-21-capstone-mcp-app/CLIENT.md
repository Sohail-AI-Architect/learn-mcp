# CLIENT.md — Stockroom Inventory (Step 21 Capstone)

## Discovery notes (30-minute interview, sample small distributor)
- Client: “Lahore Mini Distributors” (classmate/fictional small business), 8 staff, 1 manager, 1 stockroom lead.
- Today they track stock in WhatsApp messages + Excel sheets; stockouts discovered late; purchase orders are manual.
- Pain: no single view of low stock, no reorder rule, supplier lead times forgotten, no approval record.
- Constraints: staff already use ChatGPT; manager wants simple approvals; data must stay private per company; no new app training.

## One-page proposal
**Scope (in):** Stockroom Inventory MCP app in Claude/ChatGPT. Sign-in + company/roles. Products, suppliers, stock levels/movements, purchase orders. Screens: KPI dashboard, stock table, reorder form, PO card. Low-stock reorder suggestions. Tenant isolation (RLS). Confirmation before writes. Billing plan/limits for SaaS.
**Out of scope (now):** barcode scanner app, supplier EDI integrations, accounting/ERP sync, delivery GPS tracking, SSO (unless enterprise), dedicated DB unless required.
**Success:** staff can see low stock and create/approve POs in chat in < 2 minutes; no cross-company data leaks.

## Price
- Setup: $1,500 one-time (tenant setup, catalog import, training).
- Monthly: $399/month per company (includes hosting up to plan limits, support, backups).
- Costs behind it: Cloudflare Workers/DO/KV/Queues/Workflows + Neon Postgres/Hyperdrive + Stripe fees + support time. Usage limits protect margin.

## Demo feedback (live demo)
- Liked: low-stock dashboard and reorder suggestions; PO card easy to read.
- Asked for: WhatsApp alerts on low stock (future), supplier email send (future), CSV import UI.
- Concern: “Can another company see our stock?” — answered with tenant isolation/RLS and cross-tenant tests.

## Acceptance tests (client words) — results
1. “When I ask for low stock, I see only our products below reorder point.” — **PASS** (list_inventory_products/stock table; tenant-scoped).
2. “I can create a purchase order and it shows supplier, items, total.” — **PASS** (create_purchase_order with confirmation; PO card).
3. “A staff member from another company cannot see our stock.” — **PASS** (RLS cross-tenant tests including inventory tables).
4. “The dashboard shows KPIs and what needs reordering.” — **PASS** (show_inventory_dashboard intent-driven KPI dashboard).
5. “Before changing stock or creating an order, the system asks me to confirm.” — **PASS** (confirm gates on receive_stock/create_purchase_order).
