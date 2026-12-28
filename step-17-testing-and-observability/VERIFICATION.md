# Step 17 evidence

[PR checks](https://github.com/Sohail-AI-Architect/learn-mcp/pull/3/checks) identify the exact revision tested. Open the `step-17-testing-and-observability` job for the current results. [Reproduce locally](verification/README.md).

| Level | What to verify | Evidence and limits |
| --- | --- | --- |
| 1. Source | TypeScript, unused declarations, architecture and Worker build | CI runs these checks for this step. The build does not deploy. |
| 2. Automated | Vitest, OAuth tools, migrations, tenancy and retrieval | CI uses disposable PostgreSQL and deterministic embeddings. Live model agreement remains unverified. |
| 3. Browser | Two test companies, positive and denied reads, widget and text fallback | Pending on this revision. Existing screenshots document earlier work. |
| 4. Business | [Independent oracle](verification/oracle.md) | Automated database assertions run in CI. Comparison with the live tool and rendered output remains pending. |

Record a dated run link, actual release SHA and redacted browser evidence before claiming a verified release. Existing tags have not been moved.
