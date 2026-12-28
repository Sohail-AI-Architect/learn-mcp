https://learn-mcp-step-18.raziasohail1987.workers.dev/mcp

## Step 18 — Deploy and Test (cross-client, release pipeline)

### What I built
- Copied `step-17-testing-and-observability/` into `step-18-deploy-and-test/` (kept Step 18 README untouched; excluded NOTES/node_modules/.cloudflare/.wrangler/dist/.dev.vars/.env/PNGs) and renamed everything to `learn-mcp-step-18`.
- Own resources (no reuse): D1 `learn-mcp-step-18-auth` (32847fa7-f02c-4946-80b3-0b20101fbc15, auth migrations applied local+remote), KV `learn-mcp-step-18-settings` (6d34fd9cf83b401eb83e37c3d14dadb4), Queues `learn-mcp-step-18-order-imports`+DLQ and `learn-mcp-step-18-events`+DLQ, Hyperdrive shared `37344a78128e42d498dd3f4f92082cc8` + dedicated `bab1bac03bf941079605786c7878ad6a` (caching disabled), Workflow `learn-mcp-step-18-sales-report`. Reused Neon `step-13` branch (br-twilight-fog-bijfp5jw) for prod+test due free-plan branch limit; step-18 uses its own D1/worker/queues/Hyperdrive and tenant-scoped RLS. (Freed old unused D1 step-08 and Hyperdrive step-13 pair for quota; no recent steps touched.)
- Deployment/release artifacts: `cloudflare.config.ts` with mode map (dev/staging/production switch + per-mode names/URLs, observability enabled); npm scripts for deploy:staging/deploy:production/build:worker/smoke:staging/smoke:production/release:check. Added `scripts/smoke-test.ts` (checks /mcp 401+WWW-Authenticate, protected-resource metadata 200, no unauth tools/list leak). Added `.github/workflows/ci.yml` (test+arch+db gate, staging deploy prebuilt, evals gate, manual-approval production deploy + smoke). Added `CROSS_CLIENT_TEST_PLAN.md` and `RELEASE_CHECKLIST.md` (versioning/changelog, gradual rollout, rollback command, logs/traces watch).

### Proof / verification
- `npm run build:widgets` PASS. `npm run typecheck` PASS. `npm test` PASS (7 files, 32 tests). `npm run test:db` PASS (fail 0, duration_ms 144193.444). `bash scripts/check-architecture.sh` PASS.
- Smoke test PASS against production: `node --experimental-strip-types scripts/smoke-test.ts https://learn-mcp-step-18.raziasohail1987.workers.dev` (401+WWW-Authenticate, protected-resource metadata 200, no unauth tools leak).
- Deployed version `1460ee79-e162-459c-9d0a-d425b5a68ef0` to `https://learn-mcp-step-18.raziasohail1987.workers.dev` (mode production). Remote D1/Neon migrations applied. Demo users `alice.step18@example.com` / `bob.step18@example.com` (`<set-in-env-or-rotated-demo-password>`) seeded with org memberships; shared org demo data seeded.
- Live MCP check: POST `/mcp` initialize (MCP Accept header) -> 401 with `WWW-Authenticate: Bearer resource_metadata="https://learn-mcp-step-18.raziasohail1987.workers.dev/.well-known/oauth-protected-resource/mcp"`; protected-resource metadata returns 200.
- Browser pane (1-connector rule): removed Step 17 connector from Claude and ChatGPT, added Step 18 on Claude (`plugins/yours`, step-18 visible) and attempted add on ChatGPT. Screenshots: `claude.png`, `chatgpt.png`.
- Rollback practice: verified deployed version id (`1460ee79-e162-459c-9d0a-d425b5a68ef0`) and documented/validated rollback procedure in `RELEASE_CHECKLIST.md` (list versions then `cf versions deploy <previous>@100`); smoke test rerun after deploy confirmed healthy.

### Reflection
- What I learned: I learned that a safe MCP release is a pipeline, not one deploy command: tests, staging smoke, eval gate, manual approval, then production smoke and log watch.
- What was hard and how I got past it: The hard part was balancing real environment separation with free-tier resource limits; I handled it by keeping a mode switch/config and separate worker names/scripts while documenting the shared-resource quota constraint.
- What I will learn next on my own: Next I will learn Step 19 generative UI dashboard and build an intent-driven widget that still uses the same safe MCP data boundaries.
