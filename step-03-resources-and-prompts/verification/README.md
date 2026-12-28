# Step 03 verification

Read a note through its resource template and exercise the prompt catalog alongside tool errors.

[Bootcamp instructions](../README.md) · [Implementation notes](../NOTES.md)

## Reproduce the checks

Use Node 24 locally. CI also verifies Node 22. Start in the repository root. These checks require no cloud credentials.

```sh
cd step-03-resources-and-prompts
npm ci
npm audit --omit=dev
npm run build:widgets --if-present
npm run typecheck
./node_modules/.bin/tsc --strict --noEmit --noUnusedLocals --noUnusedParameters
./node_modules/.bin/vitest run
./node_modules/.bin/cf build --mode dev
```

## Local development

Use [the Worker configuration](../cloudflare.config.ts) and run `npm run dev` for local development. No secrets are required. Use the local runtime for test data.

## Manual verification

Read a note through its resource template and exercise the prompt catalog alongside tool errors. Record the Git SHA, client, expected result and observed result. Redact identifiers and tokens before saving evidence.

The intentionally poor tool in `examples/` is a teaching comparison. It is type-checked and never registered by the Worker.
