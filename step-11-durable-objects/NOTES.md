https://learn-mcp-step-11.raziasohail1987.workers.dev/mcp

## What I built
- Added a per-user UserState Durable Object (SQLite storage) bound in the same Worker as /mcp (exports.durableObject({ storage: "sqlite" }) + bindings.durableObject), keeping the MCP handler stateless (createMcpHandler).
- Added draft-order tools: add_to_draft, view_draft, clear_draft, submit_draft. Drafts are stored in the DO and submit_draft validates the draft then writes the real order to Neon through the same tenant-pinned transaction path as create_order, clearing the draft only after DB commit.
- Added per-user write rate limiting (20 write-tool calls / 60s) enforced before write tools (create_order, update_company_settings, update_company_playbook, invite_member, remove_member, add_policy_document, and draft write tools). Limit errors are clear/recoverable (429/rate_limited with retry seconds).
- Added a DO alarm to expire untouched drafts after 24 hours.

## Tenant isolation / state safety
- DO name is derived only from verified tenant identity via tenantObjectName(ctx) = org:<orgId>:user:<userId> (never from tool input/model args). Different companies never share an object even if user IDs collide.
- Tenant context still comes from verified token + DB membership/role re-check each request; tools do not accept org/user IDs.
- Cross-tenant DB suite still passes (45 pass / 0 fail), including tenant isolation and skills isolation.

## Tests (100% green)
- 
pm run build:widgets PASS
- 
pm run typecheck PASS
- 
px vitest run PASS (6 files, 26 tests)
- 
pm run test:db PASS (45 pass, 0 fail)
- New tests/durable-state.test.ts proves DO name isolation, per-user draft isolation across calls, per-user rate-limit isolation/blocking, and submit/clear draft behavior.

## Deployment / verification
- Deployed learn-mcp-step-11 (https://learn-mcp-step-11.raziasohail1987.workers.dev, version db318264-ecbc-4564-8bac-83c7d5e22c8a).
- Remote D1 auth migrations applied. Own resources: D1 learn-mcp-step-11-auth (789e89b2-a3e8-409d-858f-87f68d91893b), KV learn-mcp-step-11-settings (76324eb8a8194b7595cbea7739d2219b), Neon branches step-11/step-11-dev/step-11-test (from step-10), Hyperdrive shared 9950fd51c0e14736a3c718c2fbf5178c + dedicated b8908848ad5649909dacae5d86566e54 (caching disabled).
- Unauth POST /mcp = 401 with WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-11.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp". Protected-resource metadata = 200.
- Prod demo users seeded: alice.step11@example.com / <set-in-env-or-rotated-demo-password> (Acme shared, org_acme_shared) and bob.step11@example.com / <set-in-env-or-rotated-demo-password> (Enterprise dedicated, org_enterprise_dedicated). Playbooks seeded on shared/dedicated prod DBs.

## Browser proof (built-in pane)
- Claude: removed old Step 10 connector (free-tier 1-connector rule), added Step 11 connector (/mcp URL) on plugins page. Connector is visible; live connect/OAuth popup completion was flaky in-pane (same Claude connect symptom seen on Step 10), so full in-chat draft+rate-limit interaction screenshot could not be captured reliably. Evidence screenshot: claude.png.
- ChatGPT: no Step 10 connector was installed (verified in settings search). Added Step 11 custom MCP connector, completed OAuth sign-in/consent as Bob (Enterprise) and returned to ChatGPT; connector appears in installed plugins settings. ChatGPT in-chat draft/rate-limit interaction was not fully captured in-pane after connect. Evidence screenshot: chatgpt.png.

## Reflection
- What I learned: I learned that Durable Objects are the right place for small per-user state that must be strongly consistent, like a draft order and a rate-limit counter, while Neon remains the source of truth for real orders.
- What was hard and how I got past it: The hardest part was wiring the DO binding/config and keeping tenant-safe naming (org:<orgId>:user:<userId>) while also handling Cloudflare config/test quirks; I fixed it by checking cf config types and isolating the binding/test issues.
- What I will learn next on my own: Next I will learn to prove DO-backed flows end-to-end in live clients more reliably and add clearer operator diagnostics for MCP connect failures.
