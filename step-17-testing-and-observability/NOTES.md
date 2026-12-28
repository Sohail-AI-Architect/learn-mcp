https://learn-mcp-step-17.raziasohail1987.workers.dev/mcp

## Step 17 — Testing, Evals and Observability

### What I built
- Copied `step-16-security-hardening/` into `step-17-testing-and-observability/` (kept Step 17 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-17`.
- Own resources (no reuse): D1 `learn-mcp-step-17-auth` (ee3eafad-a8eb-4ea7-a95e-177dfcfa25b2, auth migrations applied local+remote), KV `learn-mcp-step-17-settings` (8e5c05798ad74c4293ca5543e756e092), Queues `learn-mcp-step-17-order-imports`+DLQ and `learn-mcp-step-17-events`+DLQ, Hyperdrive shared `9c921211d0d34562a033f4ac9537132a` + dedicated `fff4edae5662409780251d4a60c3b2b4` (caching disabled), Workflow `learn-mcp-step-17-sales-report`. Reused Neon `step-13` branch (br-twilight-fog-bijfp5jw) for prod+test due free-plan branch limit; step-17 uses its own D1/worker/queues/Hyperdrive and tenant-scoped RLS. (Freed old unused D1 step-07 and Hyperdrive step-12 pair for quota; no recent steps touched.)
- Testing/observability/architecture: added `ARCHITECTURE.md` (boundaries) + `scripts/check-architecture.sh` (CI-style failing check: tenant context choke point, no DB drivers in tool/widget code, no org-id key construction outside tenant helper, no orgId/userId in tool input schemas, no obvious secret logging). Added structured JSON logging (`src/observability.ts`) and wired tool/queue/event logs (tool, orgId, userId, result, requestId, duration/errorType; no secrets). Added `OBSERVABILITY.md` (how to use `cf observability tail`/dashboard logs-traces-metrics). Added eval set `evals/prompts.json` (30 realistic prompts with expected tool/widget) and automated runner `scripts/run-evals.ts` (writes `evals/results.json`/`evals/results.md`; dry/manual template when no ANTHROPIC_API_KEY).

### Proof / verification
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (7 files, 32 tests). `npm run test:db` PASS (fail 0, duration_ms 156916.7874). `bash scripts/check-architecture.sh` PASS (ARCHITECTURE CHECK PASSED). `node --experimental-strip-types scripts/run-evals.ts --dry` produced eval results template (30 prompts; no API key in env, so automated Claude API run not executed here).
- Deployed version `f21e42bb-0c01-41be-a4b5-36fede4f41d2` to `https://learn-mcp-step-17.raziasohail1987.workers.dev`. Remote D1/Neon migrations applied. Demo users `alice.step17@example.com` / `bob.step17@example.com` (`<set-in-env-or-rotated-demo-password>`) seeded with org memberships; shared org demo data seeded.
- Live MCP check: POST `/mcp` initialize (with MCP Accept header) -> 401 with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-17.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 16 connector from Claude and ChatGPT, added Step 17 on Claude (`plugins/yours`, step-17 visible) and attempted add on ChatGPT. Screenshots: `claude.png`, `chatgpt.png`.

### Reflection
- What I learned: I learned that tests and evals catch different failures: tests prove the server behavior, while evals prove the model still picks the right tool and widget for real prompts.
- What was hard and how I got past it: The hard part was keeping observability useful without leaking secrets; I solved it by logging only structured IDs/result/timing fields and sanitizing blocked keys.
- What I will learn next on my own: Next I will learn Step 18 deploy-and-test to verify the production server end to end across clients with a real rollout checklist.
