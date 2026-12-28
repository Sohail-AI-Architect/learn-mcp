@AGENTS.md

# Fork notes (`learn-mcp`)

This fork implements the CCDV-F Bootcamp Part I in self-contained per-step folders:

- `step-00-readiness-check`: readiness checklist only (no project code).
- `step-01-hello-world` through `step-21-capstone-mcp-app`: each has its own `package.json`, lockfile, source, tests, README and deployment config. Every step is self-contained; never import code across step folders.
- `step-22-know-the-exam`, `step-23-revise-weak-domains`, `step-24-timed-practice`: exam-preparation notes and fixed practice mocks (no Worker code, outside the CI build matrix).
- Upstream bootcamp-owned files stay unchanged: `README.md`, `AGENTS.md`, `SUBMITTING.md`, `RANKING.md`, `LICENSE`, step `README.md` files and `docs/`. Fork-owned additions: `PORTFOLIO.md`, this `CLAUDE.md`, `scripts/ci_hygiene.py`, `.github/workflows/ci.yml` and `step-NN-*/NOTES.md`.

## Tests and CI

- CI checks the seven readiness records, both self-tests, hygiene and every tracked step lockfile. Each Worker has its own strict TypeScript, bundle and Vitest job.
- Steps 05–21 use disposable Docker PostgreSQL for migration and integration tests. From step 07 this includes a dedicated database. From step 08 retrieval uses deterministic embeddings. No external database credentials are required.
- [Staging](STAGING.md) is an opt-in manual check on main. Never use production credentials for it.
- Run commands from inside the step folder (`cd step-NN-...`), not the repo root. Each step pins its own lockfile and dependencies.

## Config and migrations

- `step-01-hello-world` and `step-02-tool-design` intentionally use `wrangler.jsonc` (Wrangler scaffold). `step-03-resources-and-prompts` through `step-21-capstone-mcp-app` use `cloudflare.config.ts` plus `vite.config.ts` (Cloudflare CLI `cf`). Do not add `wrangler.jsonc` to steps 03–21 or `cloudflare.config.ts` to steps 01–02.
- SQL migrations: `step-NN/migrations/` holds Better Auth/D1 migrations (steps 04–21) and `step-NN/db/migrations/` holds Neon business migrations (steps 05–21). Files are named `NNNN_<lowercase_snake_case>.sql`, numbered sequentially from `0001` with no gaps in each directory. `scripts/ci_hygiene.py` enforces this.
- Each step deploys as its own Worker (`learn-mcp-step-NN`) with its own resources. Never share a queue, KV namespace, D1 database or Hyperdrive config between steps.

## Security and read-only audit rules

- Never print, paste or commit secrets, API keys, tokens or plaintext demo passwords. Keep `.dev.vars`/`.env` files untracked and commit only placeholder `.dev.vars.example`/`.env.example` values.
- Keep all text files UTF-8 without BOM with LF line endings.
- Unless the user explicitly asks for edits, treat security and audit requests as read-only: no source edits, no commits, no pushes, no deploys, and no destructive D1/Neon SQL. Ask before any live account change.
- Secret values are entered by the learner in their own terminal with `cf workers secrets update <NAME>`; never put a value in chat or a commit. Deploy only when asked.
- Never rewrite Git history or force-push without explicit confirmation.
- Do not modify another repository unless the user names it explicitly.
