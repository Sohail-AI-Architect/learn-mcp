# Step 16 verification

Check confirmation rules and audit records using the security suites.

[Bootcamp instructions](../README.md) · [Implementation notes](../NOTES.md)

## Reproduce the checks

Use Node 24 locally. CI also verifies Node 22. Start in the repository root. These checks require no cloud credentials.

```sh
cd step-16-security-hardening
npm ci
npm audit --omit=dev
npm run build:widgets --if-present
npm run typecheck
./node_modules/.bin/tsc --strict --noEmit --noUnusedLocals --noUnusedParameters
./node_modules/.bin/vitest run
./node_modules/.bin/cf build --mode dev
bash ../scripts/test-postgres.sh  # requires a local Docker daemon
```

## Local development

Use [the Worker configuration](../cloudflare.config.ts) and run `npm run dev` for local development. Copy [.dev.vars.example](../.dev.vars.example) to a private `.dev.vars` only for development. Generate a fresh `BETTER_AUTH_SECRET` and set `BETTER_AUTH_URL` to your local origin. Initialize local D1 using the migrations under `migrations/`. Use a disposable database for tests. The Docker script sets its own localhost URLs and runs migrations and integration tests. Never point local tests or seed scripts at a live service. Set the local Hyperdrive connection strings from [.env.example](../.env.example) in a private `.env`. Use the restricted connector for runtime queries and keep owner credentials separate. Use distinct shared and dedicated database targets. CI tests both and checks row-level security under the restricted role. Set `EMBEDDING_MODE=test` for offline retrieval. Live embeddings use a separate Workers AI account ID and token. Production embedding writes require an explicit flag. Generate a separate random `CONFIRMATION_SECRET`.

## Manual verification

Check confirmation rules and audit records using the security suites. Record the Git SHA, client, expected result and observed result. Redact identifiers and tokens before saving evidence.

The Workers tests use a driver stand-in that rejects database calls. The Node integration tests exercise real Postgres separately.
