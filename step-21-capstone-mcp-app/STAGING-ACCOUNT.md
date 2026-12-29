# Step 21 · Isolated Cloudflare account

This setup keeps the Worker and all Cloudflare resources in one new Free account. The shared and dedicated Neon projects already exist in Singapore. No production credentials or source data are needed. The inventory pilot omits Stripe. The default and production scripts are outside this procedure.

## One-time operator setup

1. In [Cloudflare Accounts](https://dash.cloudflare.com/), select **Create Account** and choose a Free account named `Stockroom Staging`. Existing users need an active login at least seven days old and Super Administrator on an existing account. If this is your first Cloudflare login, [sign up](https://dash.cloudflare.com/sign-up) and verify your email. See [account eligibility](https://developers.cloudflare.com/fundamentals/account/create-account/).
2. Switch into the new account. Under **Workers & Pages → Your subdomain**, register or confirm a unique [workers.dev label](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/). Copy the label without the suffix and the 32-character account ID. No custom zone, DNS changes, paid plan or production account access is needed.
3. Create a short-lived [custom API token](https://dash.cloudflare.com/profile/api-tokens) limited to **Include → Specific account → Stockroom Staging**. Use account Edit access to Workers Scripts, Workers KV Storage, D1, Hyperdrive and Queues. The corresponding API permissions may appear as Write. Use no zone or global key. The Worker uses a native AI binding. This setup does not call the AI REST API. See [permission names](https://developers.cloudflare.com/fundamentals/api/reference/permissions/).
4. From a clean checkout, enter `step-21-capstone-mcp-app` and run `npm ci` with Node 24. Use a private workstation. Copy [the input template](staging-input.example) to `staging.vars.tmp` here. Fill values privately. Keep the token and Neon passwords out of shell arguments, Git, screenshots and chat.

## Verify the existing Neon origins

| Fixture | Project and database | Tenant | Customer | Order | Expected USD |
| --- | --- | --- | --- | --- | ---: |
| A | stockroom-staging-shared | org-stage-cedar | cedar-31 | PO-A-21 | 3.00 |
| B | stockroom-staging-dedicated | org-stage-maple | maple-82 | PO-B-21 | 7.00 |

In each **new staging project** open Connect, disable pooling and choose the named database. Copy only the direct Singapore hostname into its matching field. Confirm the names and distinct endpoints. The default database `neondb` is unused. Do not clone a production branch or rerun the Neon migrations. Use only the existing `learn_mcp_connector` login. Its migration creates the role without a password. If no password is set, use the project's authorized administrator to initialize that role once, separately per staging project, with different random passwords of at least 24 characters.

For a private operator terminal, use a direct TLS-verified staging owner connection in `psql`. Verify the project, hostname, database and owner with `\conninfo` and `SELECT current_database(), current_user;` before running `\password learn_mcp_connector` at the psql prompt. Stop on any mismatch. This changes a role across that project's branch. Never grant membership, BYPASSRLS or owner access to the runtime. Use the new connector passwords in the private input file. Use random hex values or quote values containing `#` so dotenv parsing preserves them. The runtime role has business DML privileges under RLS. The preflight uses read-only transactions. Neither owner credentials nor an admin URL belong there. See [Neon with Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/).

## Provision and deploy

Run each command separately and stop on failure. Run deployment only from the approved main revision and record its full SHA. Do not use the generic `npm run deploy` alias, which selects production.

```sh
npm run staging:provision
npm run staging:check
npm run deploy:staging
npm run smoke:staging
```

- Provision verifies the account label using the Cloudflare API and logs into both Neon databases using TLS and the restricted role. A read-only transaction checks identity, missing tenant, correct tenant, wrong tenant against the same records, routing, sales, inventory and purchase totals. Both logins must pass before any cloud provisioning.
- The script creates missing resources by name. It runs the [D1 auth migration](migrations/0001_better_auth.sql) only on an empty staging database and checks the expected tables and indexes. A partial schema or mismatched Hyperdrive origin blocks deployment. A failed run may leave resources in the new account. Inspect them and retry with the same inputs. No automatic deletions.
- Provision generates independent auth and confirmation secrets once in `worker-staging.vars.tmp`. Protect and retain this ignored file. Never upload the operator input file as Worker secrets. Check performs the same validation without creating resources. The deployment command resolves the four IDs from Cloudflare, builds widgets and invokes the local cf CLI in staging mode with only the Worker secrets file. Keep the API token local and revoke it after setup. Each subsequent deployment needs a valid token and the original Worker secrets.
- Smoke checks HTTP 204 from `/_staging/ready`, a Bearer challenge on anonymous MCP requests and OAuth resource metadata. The exact MCP URL is `https://learn-mcp-step-21-staging.<label>.workers.dev/mcp`. No Cloudflare Access login page should intercept the MCP OAuth flow.

## Binding manifest

All Cloudflare resource names below use the prefix `learn-mcp-step-21-staging`. Recreate resources in the new account even if the original account has identically named fixtures. Leave those old resources untouched.

| Binding | Target |
| --- | --- |
| DB | D1 suffix `-auth`, APAC placement hint, discovered as STAGING_D1_ID |
| SETTINGS_CACHE | KV suffix `-settings`, STAGING_KV_ID |
| HYPERDRIVE | `-shared` → stockroom-staging-shared, STAGING_HYPERDRIVE_SHARED |
| HYPERDRIVE_DEDICATED | `-dedicated` → stockroom-staging-dedicated, STAGING_HYPERDRIVE_DEDICATED |
| ORDER_IMPORTS | `-order-imports` and dead-letter queue `-order-imports-dlq` |
| EVENTS_QUEUE | `-events` and dead-letter queue `-events-dlq` |
| USER_STATE / BILLING_USAGE | SQLite Durable Objects UserState / BillingUsage in this Worker |
| SALES_REPORT | SalesReportWorkflow with suffix `-sales-report` |
| AI | Workers AI binding |
| APP_MODE / BETTER_AUTH_URL | staging / the new Worker origin without /mcp |

Both Hyperdrive origins use direct PostgreSQL on port 5432, TLS and disabled query caching. Queue consumers, dead-letter routing, Durable Objects and Workflow are declared in [the configuration](cloudflare.config.ts). Confirm deployment and bindings in the new account. A passing readiness check alone cannot prove delivery.

## Connect the two test identities

Use separate synthetic Better Auth sign-ups on staging. Before authorizing either client, associate the two verified sign-up user IDs with the matching staging D1 organization and member records. Use the tenant IDs above verbatim, one membership per synthetic user. Verify the active organization for each session before OAuth. The shared Neon routing row must direct B to the dedicated binding. Do not put tenant IDs in tool arguments or mint tokens by hand.

In [the main-only GitHub environment](https://github.com/Sohail-AI-Architect/learn-mcp/settings/environments), set variable `MCP_STAGING_SUBDOMAIN_21` to the exact same label. Check `MCP_STAGING_CUSTOMER_A` and `MCP_STAGING_CUSTOMER_B` against the table. Add short-lived staging OAuth access tokens as environment secrets `MCP_STAGING_TOKEN_A` and `MCP_STAGING_TOKEN_B`. No Cloudflare or Neon credentials go to GitHub. With this label set, the smoke script refuses to send these credentials to steps 18–20.

Dispatch **Actions → CI → Run workflow → main → 21** with staging enabled. Inspect the staging-smoke job itself. In Claude and ChatGPT, verify both the positive purchase total and a real foreign order lookup returning no record. Record the dashboard, stock list and unsubmitted reorder form separately per client in [verification](VERIFICATION.md). Hold the new tag until both sets of evidence and the smoke job pass.
