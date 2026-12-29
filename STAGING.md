# Isolated staging verification

The CI job verifies an existing Worker. It never deploys, changes bindings or runs a production smoke test. The staging job is disabled on pull requests and pushes.

## Step 21 on a separate Free account

Use [the Step 21 account setup](step-21-capstone-mcp-app/STAGING-ACCOUNT.md) and its guarded commands. Step 21 has a separate account ID and a protected workers.dev label. The four binding IDs are resolved from the new account at deployment. Keep Step 21 credentials separate from earlier steps.

## Prepare a test deployment for steps 18–20

1. Choose step 18, 19 or 20. Use a staging-only Worker, D1 database, KV namespace, queues, dead-letter queues, Workflow and Durable Objects. Use new Hyperdrive configs for **two separate test databases**. Confirm their actual origins in Cloudflare and Neon. Different IDs alone cannot prove database separation. Do not reuse resources from any production step.
2. Export `STAGING_D1_ID`, `STAGING_KV_ID`, `STAGING_HYPERDRIVE_SHARED` and `STAGING_HYPERDRIVE_DEDICATED` for that step. The mode callback rejects missing IDs, duplicates and reuse of the same step's production IDs. Run `npm ci`, `npm run build:widgets` and `./node_modules/.bin/cf build --mode staging` in the step. Inspect the selected names before deploying separately through your release process.
3. Apply the step's D1 and PostgreSQL migrations only to those test services. Use a restricted connector with row-level security. Set independent auth and confirmation secrets and use test-mode payment credentials where applicable. Never copy production tokens or use production for a fallback.
4. Create two synthetic companies, one shared and one dedicated, with different users. Give each a unique customer ID and at least one order. Use distinct IDs without a shared substring, for example `cedar-31` and `maple-82`. Obtain short-lived staging bearer tokens through the normal OAuth flow. Use accounts limited to these test companies.

## Run the check

Configure the GitHub environment `staging` with a deployment branch restriction to `main`. Set its secrets `MCP_STAGING_TOKEN_A` and `MCP_STAGING_TOKEN_B` and its variables `MCP_STAGING_CUSTOMER_A` and `MCP_STAGING_CUSTOMER_B` for the chosen step. Keep tokens out of workflow inputs.

After merge, select **Actions → CI → Run workflow**, choose **main**, select the step and enable the staging checkbox. CI checks the fixed staging hostname, deployment mode, expected binding presence, anonymous rejection, authenticated initialization, catalog and four read-only order queries. A failed or empty positive query fails the job. So does any foreign row or foreign customer identifier. The probe rejects redirects and sets request deadlines. Normal auth, usage counters and logs may record the requests.

A green probe exercises authentication and the two order reads. It cannot prove asynchronous delivery, browser rendering, model quality, Stripe delivery or the physical database topology. Keep those separate release checks. Stop if either staging deployment points at production. Steps 20 and 21 have overlapping production Hyperdrive configuration in the original fork. Split those resources through a planned infrastructure migration before claiming cross-step production isolation.
