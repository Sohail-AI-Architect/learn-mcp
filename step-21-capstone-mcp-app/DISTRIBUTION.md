# DISTRIBUTION.md — Step 21 (Stockroom MCP)

This document prepares Stockroom's MCP server for directory review/listing. It is a submission-prep package, not a claim that the server has already been submitted.

## 1) Listing target and mode

- **Claude**: Connectors Directory listing (public) or custom connector URL for a single client.
- **ChatGPT**: Plugin directory listing (MCP server) or custom connector/plugin.
- **Current deployment (Step 21):** `https://learn-mcp-step-21.raziasohail1987.workers.dev/mcp`

### ChatGPT listing-safe mode (required by OpenAI plugin guidelines §5.1)
For a listed ChatGPT plugin, do **not** show plans, promote upgrades, or link to checkout. The server supports a listing mode:
- Set `CHATGPT_LISTING_MODE=1` (or `BILLING_HIDE_UPGRADE_LINKS=1`) in the Worker env for the ChatGPT-listed deployment.
- Effect: usage limits still apply (server-side), but `get_my_plan`/`upgrade_plan` hide upgrade links and return a "contact sales/support" message instead of checkout/upgrade CTAs.
- Paid upgrades are handled outside the ChatGPT listing (sales contact / direct web signup), not inside the listed plugin.

## 2) Directory checklist (Claude / MCP Apps)

- [x] Remote MCP server over Streamable HTTP at `/mcp`.
- [x] OAuth 2.1 sign-in (Better Auth + D1), scoped to the signed-in user's company.
- [x] Tenant isolation: company resolved from verified token; `org_id` enforced with Postgres RLS (`app.tenant_id` set per transaction); per-company Durable Object names; no company/user ID accepted as tool input.
- [x] Least privilege / destructive-action confirmation: write/destructive tools require explicit confirmation where appropriate; Stripe checkout opens outside chat (URL-mode link), never collects card details in chat.
- [x] Clear tool names/descriptions/schemas (Zod, `z.object(...)`), structured results + text.
- [x] Safe error messages (no secrets, no raw SQL/stack traces to model).
- [x] Privacy policy and terms draft (below).
- [x] Test account plan for reviewers (below).
- [x] Screenshots (Claude + ChatGPT) showing real usage and plan/limit behavior.
- [ ] Production domain/email/branding (use company-owned domain before public listing).
- [ ] Final legal review of privacy/terms by counsel (drafts below).
- [ ] Stripe production keys/prices/webhook endpoint configured in a production Stripe account (test mode only in bootcamp).
- [ ] Support contact / security contact email on a company domain.

## 3) Submission materials

### Privacy policy (draft)
Stockroom MCP ("Service") processes account and business data that the signed-in user authorizes through their company workspace. Data includes account identity (email, name), company membership/role, and business records the user submits or queries (customers, orders, products, reports, imports). Data is stored in Cloudflare (Workers/D1/KV/DO/Queues) and Neon Postgres; payments are processed by Stripe on Stripe-hosted pages. We do not sell personal data. We use data to provide the Service, enforce access controls, meter usage, prevent abuse, and support billing. Users may request access/deletion through the workspace admin/support contact. Production listing requires a published privacy URL on a company domain.

### Terms of service (draft)
The Service is provided for authorized business use by company members. Users must have permission to access the connected company data. The Service enforces plan limits and role-based permissions; admins/owners manage billing and membership. Payment plans are billed via Stripe; plan changes take effect only after Stripe confirms payment events. The Service is provided "as is" during evaluation; production listing requires finalized terms on a company domain.

### Test account plan for reviewers
- Provide reviewer with a dedicated demo company and two accounts (admin + member) on a staging deployment.
- Admin: can view `get_my_plan`, attempt upgrade flow (Stripe test mode), run sales/dashboard tools, and see usage.
- Member: can run read tools and see plan; cannot create checkout/upgrade (server refuses).
- Include sample seeded sales data (same demo dataset used in bootcamp) and instructions:
  1. Connect MCP URL in Claude/ChatGPT.
  2. Sign in with reviewer test account.
  3. Call `get_my_plan`.
  4. Run normal tools until plan limit message appears (or use low-limit test plan).
  5. As admin, call `upgrade_plan` (confirm=true) to receive Stripe Checkout URL (test mode) and complete test payment.
  6. After webhook, call `get_my_plan` to confirm upgraded plan.

### Screenshots needed
- Claude: connected server + `get_my_plan` result and/or usage-limit message after test-mode upgrade context.
- ChatGPT: connected server + `get_my_plan` result and/or usage-limit message.
- Billing proof (internal): Stripe test-mode checkout/webhook event log (do not include secrets).

## 4) What is still missing before real submission

- Company-owned domain + production URLs (privacy/terms/support/security).
- Real support/security contact emails.
- Stripe production account, products/prices, webhook secret, and tested live-mode runbook (currently test mode only).
- Final legal/privacy review and published policy pages.
- Reviewer test tenant/accounts created on staging with reset procedure.
- Confirm Claude/ChatGPT listing metadata (name, icon, description, categories) and screenshots meet current portal requirements.
- Pen-test/review of OAuth + billing webhook endpoints and rate/abuse limits for public traffic.

## 5) Secrets / config (never commit)

Set via `cf workers secrets update <NAME>` (values entered in terminal, not chat):
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PRICE_PRO`
- `STRIPE_PRICE_TEAM`
- `BETTER_AUTH_SECRET` (already required)
- `CONFIRMATION_SECRET` (already required)

Optional env vars:
- `CHATGPT_LISTING_MODE=1` for ChatGPT-listed deployment (hides upgrade links/CTAs).
