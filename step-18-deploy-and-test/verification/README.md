# Step 18 verification

Verify mode selection, binding separation, queue routing and sales outcomes.

[Bootcamp instructions](../README.md) · [Implementation notes](../NOTES.md)

## Reproduce the checks

Use Node 24 locally. CI also verifies Node 22. Start in the repository root. These checks require no cloud credentials.

```sh
cd step-18-deploy-and-test
npm ci
npm audit --omit=dev
npm run build:widgets --if-present
npm run typecheck
./node_modules/.bin/tsc --strict --noEmit --noUnusedLocals --noUnusedParameters
./node_modules/.bin/vitest run
./node_modules/.bin/cf build --mode dev
bash ../scripts/test-postgres.sh  # requires a local Docker daemon
npm run arch:check
npm run evals -- --dry
node ../scripts/check-mode.mjs
```

## Local development

Use [the Worker configuration](../cloudflare.config.ts) and run `npm run dev` for local development. Copy [.dev.vars.example](../.dev.vars.example) to a private `.dev.vars` only for development. Generate a fresh `BETTER_AUTH_SECRET` and set `BETTER_AUTH_URL` to your local origin. Initialize local D1 using the migrations under `migrations/`. Use a disposable database for tests. The Docker script sets its own localhost URLs and runs migrations and integration tests. Never point local tests or seed scripts at a live service. Set the local Hyperdrive connection strings from [.env.example](../.env.example) in a private `.env`. Use the restricted connector for runtime queries and keep owner credentials separate. Use distinct shared and dedicated database targets. CI tests both and checks row-level security under the restricted role. Set `EMBEDDING_MODE=test` for offline retrieval. Live embeddings use a separate Workers AI account ID and token. Production embedding writes require an explicit flag. Generate a separate random `CONFIRMATION_SECRET`. The dry run reads fixtures only. Vitest checks those expectations against authenticated tool discovery. A paid evaluation needs exported `MCP_URL`, `MCP_EVAL_TOKEN`, `ANTHROPIC_API_KEY` and optionally `EVAL_MODEL`. Use a local test user or isolated staging account. An actual model run replaces the local evaluation result files. Follow the [isolated staging checklist](../../STAGING.md) before any deployment.

## Manual verification

Verify mode selection, binding separation, queue routing and sales outcomes. Record the Git SHA, client, expected result and observed result. Redact identifiers and tokens before saving evidence.

The Workers tests use a driver stand-in that rejects database calls. The Node integration tests exercise real Postgres separately.

[Evidence and open checks](../VERIFICATION.md) · [Business cases](oracle.md)

The committed files named `results.*` are historical records. Use the authenticated Vitest catalog check for the current prompt fixtures. Prior dry runs are not evidence of model quality.
