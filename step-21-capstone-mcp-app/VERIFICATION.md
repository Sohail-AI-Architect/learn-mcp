# Step 21 evidence

[Main CI](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52278632233) completed 24 jobs successfully at [f969b84](https://github.com/Sohail-AI-Architect/learn-mcp/commit/f969b8472817804a1ce353d8d9904a384898bda8). The [Step 21 job](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52278632233/job/161673060633) passed. The [staging smoke job](https://github.com/Sohail-AI-Architect/learn-mcp/actions/runs/52278632233/job/161673946643) was skipped on push. [Reproduce locally](verification/README.md).

| Level | What to verify | Evidence and limits |
| --- | --- | --- |
| 1. Source | TypeScript, unused declarations, architecture and Worker build | CI runs these checks for this step. The build does not deploy. |
| 2. Automated | Vitest, OAuth tools, migrations, tenancy and retrieval | CI uses disposable PostgreSQL and deterministic embeddings. Live model agreement remains unverified. |
| 3. Browser | Two test companies, positive and denied reads, widget and text fallback | Pending on this revision. Existing screenshots document earlier work. |
| 4. Business | [Independent oracle](verification/oracle.md) | Automated database assertions run in CI. Comparison with the live tool and rendered output remains pending. |

## Staging checkpoint · 29 December 2026

**Release pending.** The database checks below ran in two new staging-only Neon projects. No Worker deployment or authenticated client run has been verified for this revision.

| SQL check | A · shared | B · dedicated |
| --- | ---: | ---: |
| Migration records | 18 | 18 |
| Sales orders for the fixture customer | 2 | 2 |
| Units on hand | 0 | 22 |
| Purchase order value | USD 3.00 | USD 7.00 |
| Key tables with forced RLS, tenant policy and connector SELECT | 7/7 | 7/7 |

The setup used one guarded transaction per fresh database. It ran the Step 21 [migrations](db/migrations) in order, folded the transaction boundaries in 0009 into the outer transaction and grouped the 0017 demonstration inserts by tenant to respect RLS. The migration ledger stores the source file checksums. The two test companies use separate fixtures from the demonstration records. The shared database also holds the dedicated tenant's routing entry.

The SQL editor used the owner role to inspect fixtures and the PostgreSQL catalog. The connector role is neither a superuser nor exempt from RLS. The owner could not switch to that role. **Cross-tenant access through the deployed connector remains untested.** The seven checks cover tenants, customers, orders, inventory products, stock levels, purchase orders and purchase order items.

A staging KV namespace and four queues exist for imports, events and their dead letters. Consumer bindings remain pending. The staging environment allows only the main branch and has both fixture customer variables. D1 and Hyperdrive capacity block the deployment. Follow the [staging checklist](../STAGING.md) before issuing two independent staging OAuth tokens or dispatching the Step 21 smoke test.

## Client acceptance

Use only the staging connector. For each client, select the signed-in fixture and compare the raw tool response with the rendered view. Use the known own and foreign test purchase order IDs when prompted. A refusal without a tool call does not demonstrate tenant isolation.

| Prompt | Expected evidence | Claude | ChatGPT |
| --- | --- | --- | --- |
| Show my inventory dashboard. | A shows zero units and one low-stock product. B shows 22 units. | Pending | Pending |
| Show stock levels and reorder points. | One product per fixture, reorder point 10. | Pending | Pending |
| Open the reorder form without submitting. | Visible form, no submission or new purchase order. | Pending | Pending |
| Show my purchase order and calculate its total. | A has 3 units at USD 1.00. B has 7 units at USD 1.00. | Pending | Pending |
| Look up another test company's purchase order. | Denied or no record, with no foreign details. | Pending | Pending |

Record the deployed SHA, Worker version, dated smoke run and actual results. Attach three distinct redacted screens per client under [verification](verification/) covering the dashboard, stock table and unsubmitted form. Exclude tokens, personal data, account identifiers and browser chrome. Preserve the original tag. Publish the v2 tag only after smoke and both clients pass on the verified revision.
