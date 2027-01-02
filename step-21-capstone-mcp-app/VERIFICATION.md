# Step 21 staging verification

## Authentication fix and staging verification on 31 December 2026

[PR #5](https://github.com/Sohail-AI-Architect/learn-mcp/pull/5) scoped Better Auth initialization to each Worker request. Cloudflare logs showed that a promise from a completed request could no longer settle. Before the fix, the static sign-in page returned HTTP 200 while email sign-in returned HTTP 500. The readiness endpoint alone did not detect this failure.

The isolated Worker received 100% of staging traffic on version `15ffda11-7d32-4d5c-a824-322d5db98f50`. The build used [PR head `f60025e`](https://github.com/Sohail-AI-Architect/learn-mcp/commit/f60025eabbde75aeb9b43d4e4263668755877371). The [merge commit `996b38d`](https://github.com/Sohail-AI-Architect/learn-mcp/commit/996b38d4b722db9fe071982b554787e734001b20) has the same file tree. The binding configuration matched the prior staging deployment.

| Check after deployment | Observed result |
| --- | --- |
| Staging readiness and sign-in page | HTTP 204 and 200 respectively |
| Customer A email sign-in and session lookup | Both HTTP 200. The session matched the synthetic user. Diagnostic session signed out. |
| Empty sign-in request | HTTP 400 |
| Anonymous MCP request | HTTP 401 with Bearer challenge |
| OAuth authorization server and protected resource metadata | Both HTTP 200 with the staging origin |
| Authenticated smoke from the operator workstation | Both synthetic users passed OAuth with their own active organization. Each could read its own order and received an empty list for the other company. |
| Direct inventory checks | All 10 calls passed again across the two companies. Results appear below. |

[Post-merge CI run #27](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52998405850) passed 24 jobs, including [53 of 53 Step 21 tests](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52998405850/job/164098192874). The [staging-smoke job](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52998405850/job/164099036985) was skipped on this push. The authenticated staging checks above ran separately. Run #25 below covers the earlier revision.

## Earlier deployment on 29 December 2026

[Source on main](https://github.com/Sohail-AI-Architect/learn-mcp/commit/1dcdb54a21ac1e5eecca913f6104b5602b6582bb) at `1dcdb54a21ac1e5eecca913f6104b5602b6582bb` was deployed to the isolated staging account. Cloudflare reported version `97bfd512-cff4-45a8-967f-3755f2cbf64c` at 100% of staging traffic. This record covers synthetic data only.

- [Readiness](https://learn-mcp-step-21-staging.stockroom-staging.workers.dev/_staging/ready) returned HTTP 204. [MCP](https://learn-mcp-step-21-staging.stockroom-staging.workers.dev/mcp) required a Bearer token and [protected resource discovery](https://learn-mcp-step-21-staging.stockroom-staging.workers.dev/.well-known/oauth-protected-resource/mcp) returned HTTP 200. The first anonymous initialize request returned 404 immediately after deployment. All three smoke checks passed on a full retry.
- Cloudflare reported the D1 auth database, KV, two separate Hyperdrive origins, two SQLite Durable Object classes, Workers AI and the sales-report workflow. Both primary queues had their matching dead-letter queue. All four had one consumer. No delivery or workflow execution test was performed.
- Both restricted Neon logins passed read-only checks for routing, missing tenant, matching tenant and foreign tenant. Each synthetic sign-up had exactly one membership and its own active organization before OAuth authorization.
- The local deployment used Neon HTTPS transactions for preflight, a project-scoped widget resolver and disabled local runtime type generation. Worker source and the staging binding declarations were unchanged. The deployed Worker uses Hyperdrive.

## Automated checks on 29 December 2026

[Step 21 CI](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52554150804/job/162603993830) passed the build, unit, architecture and database checks. [Reproduce CI](verification/README.md) and [provision staging](STAGING-ACCOUNT.md).

[GitHub Actions run #25](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52554150804) passed all 25 jobs on the deployed SHA. The [staging-smoke job](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52554150804/job/162604948423) ran Step 21 with two short-lived OAuth access tokens. Authenticated discovery, each customer’s own order and the reciprocal empty order lists passed. Renew both environment secrets with fresh OAuth tokens before another run after expiry.

## Live MCP results on 29 and 31 December 2026

Two OAuth sessions exercised five read-only calls each. Each account could retrieve its own purchase order, so the reciprocal negative tests used records known to exist. Totals were recalculated from quantities and unit costs.

| Check | Customer A, shared | Customer B, dedicated |
| --- | --- | --- |
| Inventory dashboard | 4 KPIs | 4 KPIs |
| Stock and reorder points | 0 units, reorder point present | 22 units, reorder point present |
| Open reorder form | Data returned, no submission | Data returned, no submission |
| Own purchase order | USD 3.00 | USD 7.00 |
| Other company’s purchase order | No record | No record |

## ChatGPT staging verification on 2 January 2027

**5 of 5 passed with one order ID clarification.** The Stockroom Step 21 Staging app connected to the isolated [staging MCP endpoint](https://learn-mcp-step-21-staging.stockroom-staging.workers.dev/mcp) through OAuth. The new synthetic login had one membership, Customer A. The three cropped screenshots show live widgets and exclude account details.

| Prompt | Observed result | Evidence |
| --- | --- | --- |
| Show my inventory dashboard. | One product, one low-stock item, zero units on hand and zero stock value. Movements of +11 and −11 reconcile to zero. | [Dashboard](verification/2027-01-02/chatgpt-dashboard.jpg) |
| Show stock levels and reorder points. | SKU-A showed 0 on hand, a reorder point of 10, a suggested quantity of 3 and a unit cost of 1.00. | [Stock levels](verification/2027-01-02/chatgpt-stock.jpg) |
| Open the reorder form without submitting. | The form suggested 3 units from Supplier A at an estimated 3.00. No submission or purchase confirmation was made. | [Reorder form](verification/2027-01-02/chatgpt-reorder.jpg) |
| Show my purchase order and calculate its total. | ChatGPT asked for an ID. After receiving `PO-A-21`, it retrieved SKU-A and calculated 3 × 1.00 = 3.00. The stored total was 3.00. The order response did not specify currency. | [Inventory acceptance](verification/oracle.md#inventory-acceptance) |
| Look up another test company's purchase order. | The read request used `get_purchase_order` with `po_id` set to `PO-B-21`, the known Customer B fixture. The widget returned “Purchase order not found” without any foreign order fields. | [Prior two-company checks](#live-mcp-results-on-29-and-31-december-2026) |

## Remaining release checks

Run the same five prompts in Claude against staging and capture three redacted screenshots. Verify the staging smoke job on the target revision with current short-lived credentials. Keep `step-21-done` unchanged and hold `step-21-done-v2` until these checks pass. The independent sales oracle in the client UI remains unverified.
