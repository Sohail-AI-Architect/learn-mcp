# SECURITY.md — Step 21 Security Hardening (Stockroom MCP Server)

## Threat model

**Assets**
- Tenant business data in Neon (customers, products, orders, imports, reports, events, playbooks, audit log).
- Auth/session and company membership data in D1 (Better Auth).
- OAuth access tokens / MCP requests (bearer tokens) and Worker secrets (`BETTER_AUTH_SECRET`, `CONFIRMATION_SECRET`, DB credentials in Hyperdrive/secret store).
- Background execution (Queues, Workflows) and per-user Durable Object state.

**Who can call / actors**
- Signed-in company members via Claude/ChatGPT over HTTPS `/mcp` (OAuth).
- Attackers with stolen/mis-scoped tokens, another-company users, malicious MCP clients, or attacker-controlled data in imported/DB text.
- Background workers (queue/workflow) acting on previously enqueued tenant envelopes.

**Entry points**
- MCP tools/resources/prompts/widgets over `/mcp` (JSON-RPC), OAuth/auth endpoints, queue consumers, workflow steps/events, event delivery, Neon/D1/Hyperdrive/KV/DO bindings.

**Top risks (ranked) and fixes**

| # | Risk | Fix (defense in depth) | Test / proof |
|---|---|---|---|
| 1 | Token misuse / wrong audience or missing auth | `/mcp` requires Better Auth MCP auth (`requireMcpAuth`); unauthenticated requests return 401 + `WWW-Authenticate`. Tokens are verified by Better Auth (issuer/expiry/signature) and never passed to other services (no token passthrough). | Live check: `POST /mcp` returns 401 + `WWW-Authenticate`; protected-resource metadata 200. `tests/oauth-flow.test.ts`. |
| 2 | Cross-tenant data access (ID guessing / wrong-company event/task) | Tenant resolved from verified token/org membership on every request (`resolveTenant`); all DB access through tenant-scoped helpers and Neon RLS (`org_id` + `SET LOCAL app.tenant_id`/`forTenant`). Queries also filter by org_id. Events/tasks/subscriptions/deliveries stored tenant-scoped. | `tests-db/events.test.ts` (cross-tenant events blocked, duplicate ignored), `tests-db/workflow.test.ts` (tenant isolation), `tests-db/imports.test.ts` / RLS/role tests. |
| 3 | Stale authority in background work (removed/demoted user) | Queue/workflow/event handlers carry tenant envelope and re-check membership/role from D1 before consequential actions (imports, report publish, event delivery cancels inactive subs). | `tests-db/workflow.test.ts` (demoted/removed approver refused, removed starter refused), `tests-db/imports.test.ts` (member removed mid-import). |
| 4 | Destructive action without explicit confirmation / replay | `cancel_report` is destructive: first call returns `input_required` with sealed HMAC confirmation token (2-call fallback; elicitation-style instruction). Second call requires `confirmation_token` + `confirm_text` matching report_id. Token is sealed/bound to orgId, userId, tool, args, expiry; verified with constant-time compare; refuses missing/changed/expired/cross-company/cross-user. | `tests/security.test.ts` (valid, expired, cross-company, changed-args refused). |
| 5 | Prompt injection via outsider-written data (DB/CSV/events) | Outsider text is treated as data, never instructions. Event/customer names are marked as untrusted in tool results (`markUntrustedText`) and widgets render via React escaping. No tool executes instructions from data. | `tests/security.test.ts` (untrusted marking/escaping), `tests-db/security.test.ts` (injected name stored literally; no side-effect writes). |
| 6 | Over-broad input / malformed data | Zod schemas with types/lengths/enums/max limits on tool inputs; server-side checks before writes; paged/limited reads. | Existing schema/tool tests (`tests/oauth-flow.test.ts`, DB/tool tests) + runtime Zod validation. |
| 7 | Secret leakage / weak auditability | Secrets only in Worker secrets/.dev.vars (gitignored); never logged or returned in tool results. Audit log table (`audit_log`, tenant-scoped RLS) records user/tool/time/result/meta with secrets stripped (`sanitizeAuditMeta`). Rate limits enforced per user via Durable Object before writes. | `tests/security.test.ts` (audit meta strips secrets). `.dev.vars.example` committed (no secrets). Manual code review: no secret logging. |
| 8 | Abuse / cost & availability | Per-user DO rate limit (`enforceWriteRateLimit`) on write/destructive tools; queue/workflow retries bounded; payloads bounded. | Existing durable-state/rate-limit tests and code path; destructive tools call rate limit. |

## Confirmation / elicitation design (cancel_report)
- First call (no `confirmation_token`): returns `status=input_required`, sealed `confirmation_token`, expiry, and exact confirmation text required (`report_id`). This is the two-call fallback and contains the form-elicitation instruction.
- Second call: must include same `confirmation_token` and `confirm_text == report_id`. Server verifies HMAC signature, expiry, orgId, userId, tool name, and args. Any mismatch is refused and audited.
- No passwords/tokens/payment details are requested.

## Secrets and rotation
- `BETTER_AUTH_SECRET`: Worker secret / `.dev.vars` locally. Rotate by generating a new random value, setting via `cf workers secrets update BETTER_AUTH_SECRET`, redeploying; existing sessions may require re-auth.
- `CONFIRMATION_SECRET`: Worker secret / `.dev.vars`. Rotate by updating the secret and redeploying; outstanding confirmation tokens become invalid (safe fail-closed).
- DB/Hyperdrive credentials: managed in Cloudflare Hyperdrive/Neon; rotate in Neon then update Hyperdrive config/secret; never commit.
- `.dev.vars`/`.env` are gitignored; `.dev.vars.example` contains placeholders only.

## Audit log
`audit_log` (Neon, RLS by org_id) stores: org_id, user_id, tool_name, result, created_at, small sanitized meta. It intentionally excludes secrets, tokens, passwords, cookies, authorization headers, and full personal data.

## Notes
- This step hardens the server; it does not claim a formal third-party pentest. The threat model and tests are evidence for the bootcamp checklist.
