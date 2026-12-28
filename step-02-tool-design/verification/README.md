# Step 02 verification

Create, page and delete notes. Check invalid cursors, page sizes and read-only annotations.

[Bootcamp instructions](../README.md) · [Implementation notes](../NOTES.md)

## Reproduce the checks

Use Node 24 locally. CI also verifies Node 22. Start in the repository root. These checks require no cloud credentials.

```sh
cd step-02-tool-design
npm ci
npm audit --omit=dev
npm run build:widgets --if-present
npm run typecheck
./node_modules/.bin/tsc --strict --noEmit --noUnusedLocals --noUnusedParameters
./node_modules/.bin/vitest run
./node_modules/.bin/wrangler deploy --dry-run
```

## Local development

Use [the Worker configuration](../wrangler.jsonc) and run `npm run dev` for local development. No secrets are required. Use the local runtime for test data.

## Manual verification

Create, page and delete notes. Check invalid cursors, page sizes and read-only annotations. Record the Git SHA, client, expected result and observed result. Redact identifiers and tokens before saving evidence.

The intentionally poor tool in `examples/` is a teaching comparison. It is type-checked and never registered by the Worker.
