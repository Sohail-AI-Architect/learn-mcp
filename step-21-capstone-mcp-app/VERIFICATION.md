# Step 21 staging verification

## Deployment on 29 December 2026

[Source on main](https://github.com/Sohail-AI-Architect/learn-mcp/commit/1dcdb54a21ac1e5eecca913f6104b5602b6582bb) at `1dcdb54a21ac1e5eecca913f6104b5602b6582bb` was deployed to the isolated staging account. Cloudflare reported version `97bfd512-cff4-45a8-967f-3755f2cbf64c` at 100% of staging traffic. This record covers synthetic data only.

- [Readiness](https://learn-mcp-step-21-staging.stockroom-staging.workers.dev/_staging/ready) returned HTTP 204. [MCP](https://learn-mcp-step-21-staging.stockroom-staging.workers.dev/mcp) required a Bearer token and [protected resource discovery](https://learn-mcp-step-21-staging.stockroom-staging.workers.dev/.well-known/oauth-protected-resource/mcp) returned HTTP 200. The first anonymous initialize request returned 404 immediately after deployment. All three smoke checks passed on a full retry.
- Cloudflare reported the D1 auth database, KV, two separate Hyperdrive origins, two SQLite Durable Object classes, Workers AI and the sales-report workflow. Both primary queues had their matching dead-letter queue. All four had one consumer. No delivery or workflow execution test was performed.
- Both restricted Neon logins passed read-only checks for routing, missing tenant, matching tenant and foreign tenant. Each synthetic sign-up had exactly one membership and its own active organization before OAuth authorization.
- The local deployment used Neon HTTPS transactions for preflight, a project-scoped widget resolver and disabled local runtime type generation. Worker source and the staging binding declarations were unchanged. The deployed Worker uses Hyperdrive.

## Automated checks

[Step 21 CI](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52554150804/job/162603993830) passed the build, unit, architecture and database checks. [Reproduce CI](verification/README.md) and [provision staging](STAGING-ACCOUNT.md).

[GitHub Actions run #25](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52554150804) passed all 25 jobs on the deployed SHA. The [staging-smoke job](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52554150804/job/162604948423) ran Step 21 with two short-lived OAuth access tokens. Authenticated discovery, each customer’s own order and the reciprocal empty order lists passed. Renew both environment secrets with fresh OAuth tokens before another run after expiry.

## Live MCP results

Two OAuth sessions exercised five read-only calls each. Each account could retrieve its own purchase order, so the reciprocal negative tests used records known to exist. Totals were recalculated from quantities and unit costs.

| Check | Customer A, shared | Customer B, dedicated |
| --- | --- | --- |
| Inventory dashboard | 4 KPIs | 4 KPIs |
| Stock and reorder points | 0 units, reorder point present | 22 units, reorder point present |
| Open reorder form | Data returned, no submission | Data returned, no submission |
| Own purchase order | USD 3.00 | USD 7.00 |
| Other company’s purchase order | No record | No record |

## Client evidence still required

Direct MCP calls do not verify rendering in Claude or ChatGPT. Run the five checks above in each client against the staging endpoint, capture at least three redacted screenshots per client, and compare the rendered values with the [inventory acceptance cases](verification/oracle.md). Keep the form unsubmitted. Historical screenshots do not count for this revision.

Keep `step-21-done` unchanged. Hold `step-21-done-v2` until the staging smoke job and both sets of client evidence pass. Live model agreement and the independent sales oracle in the client UI remain unverified.
