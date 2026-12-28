https://learn-mcp-step-16.raziasohail1987.workers.dev/mcp

## Step 16 — Security Hardening for MCP Servers

### What I built
- Copied `step-15-events/` into `step-16-security-hardening/` (kept Step 16 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-16`.
- Own resources (no reuse): D1 `learn-mcp-step-16-auth` (201f9bf9-c724-4f60-821b-d68fd7660ab7, auth migrations applied local+remote), KV `learn-mcp-step-16-settings` (4cc93d7fe6954436857a4835636798ff), Queues `learn-mcp-step-16-order-imports`+DLQ and `learn-mcp-step-16-events`+DLQ, Hyperdrive shared `70bc6fa16c8f477d8f68444462cc3526` + dedicated `6a4e6eebed4f43258bd0fbc0f1768f61` (caching disabled), Workflow `learn-mcp-step-16-sales-report`. Reused Neon `step-13` branch (br-twilight-fog-bijfp5jw) for prod+test due free-plan branch limit; step-16 uses its own D1/worker/queues/Hyperdrive and tenant-scoped RLS. (Freed old unused D1 step-06 and Hyperdrive step-11 pair for quota.)
- Security hardening (`SECURITY.md` threat model): auth required on `/mcp` (401+WWW-Authenticate), tenant resolved from verified token+DB membership on every request, RLS + tenant-scoped queries, no token passthrough. Destructive `cancel_report` now requires confirmation (2-call fallback / elicitation-style input_required): sealed HMAC `confirmation_token` bound to orgId+userId+tool+args+expiry, constant-time verify; refuses missing/changed/expired/cross-company/cross-user confirmations and wrong confirm_text. Audit log table (`audit_log`, RLS) records tool/user/time/result with secrets stripped. Event/outsider text marked untrusted in tool results; widgets escape via React. Rate limits enforced on write/destructive tools.
- Added `src/security.ts` (seal/verify confirmation, untrusted marking, audit meta sanitization) and migration `0015_audit_log.sql`.

### Proof / verification
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (7 files, 32 tests incl. `tests/security.test.ts` for expired/cross-company/changed confirmation refusal, untrusted marking, audit secret stripping). `npm run test:db` PASS (fail 0, duration_ms 154282.8442; includes events tenant isolation/duplicate ignore, workflow authority checks, imports idempotency/mid-run removal, and `tests-db/security.test.ts` injected outsider text stored as data with no side-effect writes).
- Deployed version `73ed63c6-1bee-4a21-a513-4e0234877b67` to `https://learn-mcp-step-16.raziasohail1987.workers.dev`. Remote D1/Neon migrations applied. Demo users `alice.step16@example.com` / `bob.step16@example.com` (`<set-in-env-or-rotated-demo-password>`) seeded with org memberships.
- Live MCP check: unauthenticated POST `/mcp` initialize -> 401 with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-16.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 15 connector from Claude and ChatGPT, added Step 16 connector on Claude (`plugins/yours`, step-16 visible) and attempted add on ChatGPT (Step 15 uninstalled). Screenshots: `claude.png`, `chatgpt.png`.

### Reflection
- What I learned: I learned that MCP security is mostly about making the server enforce rules itself: verify tokens, bind tenant identity, and require explicit confirmation for destructive actions.
- What was hard and how I got past it: The hard part was making confirmations safe in a stateless flow; I fixed it by sealing request state with HMAC over org/user/tool/args/expiry and refusing any mismatch or replay.
- What I will learn next on my own: Next I will learn Step 17 testing/evals/observability and prove the server with automated checks and traces.
