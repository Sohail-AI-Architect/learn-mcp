# Release checklist (Step 21)

## Before merge / deploy
- [ ] `npm run release:check` passes (widgets build, typecheck, vitest, architecture check).
- [ ] `npm run test:db` passes (fail 0) against test DB.
- [ ] No secrets in diff (`.dev.vars`, `.env`, tokens, keys). Only `.dev.vars.example` committed.
- [ ] DB migration is backward-compatible (expand first; deploy code; contract later).
- [ ] ARCHITECTURE.md / boundaries unchanged unless rule-change reviewed separately.
- [ ] Version/changelog note prepared (what changed, risk, rollback plan).

## Staging

- [ ] Confirm all [staging prerequisites](../STAGING.md) and verify physical database isolation.
- [ ] Follow the [isolated account setup](STAGING-ACCOUNT.md) and run `npm run staging:provision` then `npm run staging:check`.
- [ ] Deploy the approved main revision with `npm run deploy:staging`.
- [ ] Run smoke test: `npm run smoke:staging`.
- [ ] Verify the new account label, customer variables and short-lived OAuth tokens. Run the opt-in Step 21 CI smoke job on that same main revision.
- [ ] Run cross-client manual test plan against staging for changed areas.
- [ ] Run evals against staging (export staging-only `MCP_EVAL_TOKEN`, `MCP_URL` and a private `ANTHROPIC_API_KEY`, then run `npm run evals`); block release if pass rate drops.
- [ ] Check `cf observability tail learn-mcp-step-21-staging` for errors during smoke.

## Production release
- [ ] Manual approval recorded.
- [ ] Deploy production: `npm run deploy:production` (or CI prebuilt deploy).
- [ ] Run smoke test: `npm run smoke:production`.
- [ ] Verify `/mcp` returns 401 + `WWW-Authenticate`; protected-resource metadata returns 200.
- [ ] Run cross-client sanity checks (Claude + ChatGPT): list tools, one read tool, one widget.
- [ ] Watch logs/traces/metrics for 15-30 minutes (error rate, tool failures, latency, queue/workflow failures).

## Rollback
- [ ] If smoke fails or error rate spikes: roll back immediately.
- [ ] Rollback command (Cloudflare versions): `npx cf versions list --name learn-mcp-step-21` then `npx cf versions deploy <previous-version-id>@100 --name learn-mcp-step-21 -y`.
- [ ] After rollback, rerun smoke test and confirm clients recover.
- [ ] Open/fix issue through normal CI path; do not hotfix by skipping tests.

## Post-release
- [ ] Record version ID, smoke result, and client test notes in NOTES.md.
- [ ] Confirm no cross-tenant leaks (tenant isolation suite stays green before release).
- [ ] Keep secrets per environment; rotate if exposed.
