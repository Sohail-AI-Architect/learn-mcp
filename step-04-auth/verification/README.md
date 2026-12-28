# Step 04 verification

Check OAuth discovery, bearer challenges, membership and metadata size limits.

[Bootcamp instructions](../README.md) · [Implementation notes](../NOTES.md)

## Reproduce the checks

Use Node 24 locally. CI also verifies Node 22. Start in the repository root. These checks require no cloud credentials.

```sh
cd step-04-auth
npm ci
npm audit --omit=dev
npm run build:widgets --if-present
npm run typecheck
./node_modules/.bin/tsc --strict --noEmit --noUnusedLocals --noUnusedParameters
./node_modules/.bin/vitest run
./node_modules/.bin/cf build --mode dev
```

## Local development

Use [the Worker configuration](../cloudflare.config.ts) and run `npm run dev` for local development. Copy [.dev.vars.example](../.dev.vars.example) to a private `.dev.vars` only for development. Generate a fresh `BETTER_AUTH_SECRET` and set `BETTER_AUTH_URL` to your local origin. Initialize local D1 using the migrations under `migrations/`.

## Manual verification

Check OAuth discovery, bearer challenges, membership and metadata size limits. Record the Git SHA, client, expected result and observed result. Redact identifiers and tokens before saving evidence.
