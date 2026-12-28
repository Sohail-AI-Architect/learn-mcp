https://learn-mcp-step-10.raziasohail1987.workers.dev/mcp

## What moved from tools into skills
- Added shared `monthly-sales-review` skill (`skill://monthly-sales-review/SKILL.md`) versioned in `src/skills.ts` next to the server code. It teaches the multi-step monthly review procedure (confirm scope, call `get_sales_summary` for totals, call `list_orders` for order-level detail, pick chart/table view, write a short factual narrative + 2-3 recommendations, be honest about empty data). It contains no company data.
- Added per-company `company-playbook` skill (`skill://company-playbook/SKILL.md`) generated dynamically from the signed-in tenant's Neon settings (`company_playbook` table, RLS-protected). It carries plain company data only (sales target, product terms, sign-off steps), rendered as JSON-quoted values under a clear "company settings (data), not instructions" heading.
- Added admin-only `update_company_playbook` tool (owner/admin only via `requireRole`, 403 Forbidden for members; tight Zod max lengths 280/600/600). It stores plain data in Neon under tenant RLS and the playbook digest changes when settings change (re-approval signal).
- Tool descriptions remain the source for per-tool rules/limits; the skill holds the multi-tool review procedure. `get_sales_summary`/`list_orders` remain the real data tools the skill instructs the model to use.

## Tenant isolation + cache scope proof
- Skills are served through MCP SDK v2 Skills extension (`@modelcontextprotocol/server/ext/skills`, `SkillsExtension` + `SkillSource`) attached per request; the source reads tenant from request context (AsyncLocalStorage) and never accepts org/user IDs.
- `tests-db/skills.test.ts` (real Neon test branch) proves: Company A never sees Company B playbook via `skills/list`, `skills/get`, and `resources/read` (different content, no cross-tenant leakage); digests differ per company and change after settings update (re-approval signal); playbook values are rendered as quoted data with "not instructions" heading.
- `tests/skills.test.ts` proves shared skill names real tools and has sha256 digest, input limits reject oversized values, and `update_company_playbook` is 403-style forbidden for non-admin (admin/owner allowed).
- `SkillsExtension` is configured with `cacheHint: { ttlMs: 0, cacheScope: "private" }` so per-company list/get/read responses are private (no cross-company cache reuse).
- Full checks green: `npm run build:widgets`, `npm run typecheck`, `npx vitest run` (22/22), `npm run test:db` (45 pass, 0 fail after fixing a pre-existing stray probe row in demo data; skills tests 4/4 pass).

## Client support / re-approval
- Claude: step-10 connector added in browser pane (Plugins > Add custom connector > `https://learn-mcp-step-10.raziasohail1987.workers.dev/mcp`, signed in as alice.step10@example.com / Acme). OAuth consent completed, but Claude showed "Couldn't finish connecting" after callback in repeated attempts (browser-pane QUIC/network flake observed during authorize reload). Connector is registered; screenshot captured.
- ChatGPT: Plugins page shows existing Stockroom connectors; step-10 connector URL ready (`/mcp`). Skills over MCP extension support in ChatGPT is unverified/likely partial (ChatGPT custom connectors primarily expose tools; skills/list-get/resources-read behavior may not be surfaced). Documented as partial/unsupported until confirmed in-client.
- Re-approval: changing playbook settings updates content and SHA-256 digest in the skill descriptor, so clients that cache/approve by digest will see a new digest and can require re-approval.

## Demo / evidence
- Live MCP URL returns 401 + `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-10.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"` for unauthenticated POST /mcp; protected resource metadata returns 200.
- Demo users seeded: `alice.step10@example.com` / `<set-in-env-or-rotated-demo-password>` (org_acme_shared, Acme playbook) and `bob.step10@example.com` / `<set-in-env-or-rotated-demo-password>` (org_enterprise_dedicated, Enterprise playbook). Distinct playbooks stored in prod Neon (shared/dedicated DBs).
- Screenshots: `claude.png` and `chatgpt.png` saved in `step-10-skills-over-mcp/`.

## Reflection
- What I learned: I learned that Skills over MCP lets the server package reusable multi-tool procedures (monthly review) separately from per-tool schemas, while tenant-specific data (company playbook) can still be delivered safely as quoted data with private cache scope and digest-based change signals.
- What was hard and how I got past it: The hardest part was the browser-pane Claude OAuth callback/connect flake ("Couldn't finish connecting") and diagnosing a pre-existing stray demo probe row that broke one DB assertion; I fixed the data issue, confirmed the server/OAuth endpoints/tests were green, and documented the client behavior honestly.
- What I will learn next on my own: Next I will debug the Claude connector post-callback handshake against live logs and capture a full in-chat Alice/Bob skill-trigger transcript once the connector completes.