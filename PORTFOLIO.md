# Portfolio: Stockroom MCP Apps — CCDV-F Bootcamp Part I

This repository is my completed fork of the [Panaversity CCDV-F Bootcamp Part I](https://github.com/panaversity/learn-mcp): a hands-on build of **Stockroom's** multi-tenant remote MCP server and MCP Apps, step by step, on Cloudflare Workers.

The bootcamp's upstream material (`README.md`, `AGENTS.md`, `SUBMITTING.md`, `RANKING.md`, step READMEs and `docs/`) stays intact so the fork can still sync with the upstream bootcamp. This page is a portfolio index for the implementation work in this fork.

[![CI](https://github.com/Sohail-AI-Architect/learn-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Sohail-AI-Architect/learn-mcp/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-166534)](LICENSE) ![TypeScript](https://img.shields.io/badge/TypeScript-155e75) ![Cloudflare Workers](https://img.shields.io/badge/Cloudflare%20Workers-155e75)

## Explore the implementation

Start with the verification matrix, then compare the first tool with the final Stockroom app. This is a learner implementation in a Panaversity course fork. The upstream curriculum remains intact.

[Inspect CI runs](https://github.com/Sohail-AI-Architect/learn-mcp/actions) · [First implementation](step-01-hello-world/)

### Verify the first tool locally

Use Node.js 24. The first step runs without provider credentials.

~~~sh
cd step-01-hello-world
npm ci
npm run typecheck
npm test
~~~

## What I built

I completed all 21 build steps (`step-01` through `step-21`), each in its own self-contained project folder and deployed as its own Worker (`learn-mcp-step-01` … `learn-mcp-step-21`). Steps 22–24 contain the exam-preparation notes and fixed practice mocks.

| Steps | Focus | What the implementation adds |
| --- | --- | --- |
| 01–03 | MCP foundations | Remote MCP server on Cloudflare Workers at `/mcp`, tool design with Zod 4 schemas and structured results, resources and prompts. |
| 04 | Authentication | Better Auth on D1 with organizations, memberships and roles. |
| 05–06 | Production data | Neon Postgres via Hyperdrive, relational schema design (1NF–3NF), paginated and transactional tools, row-level security (RLS). |
| 07 | Multi-tenancy | Tenant context resolved from the verified token on every request, shared-table RLS, dedicated Neon database routing for enterprise tenants, cross-tenant isolation tests. |
| 08 | Semantic search | pgvector on Neon with Workers AI `bge-m3` embeddings, tenant-scoped search that cites sources or abstains, retrieval evaluation set. |
| 09 | Generative UI | React MCP Apps widgets bundled into self-contained `ui://` resources. |
| 10 | Skills over MCP | Shared and per-company skills with tenant-scoped visibility. |
| 11 | Per-user state | Durable Objects for draft orders and write rate limits, named only from verified tenant identity. |
| 12–15 | Background and long-running work | Queues for background imports, Cloudflare Workflows for durable jobs, Tasks backed by the step 13 Workflow, and Events. |
| 16 | Security hardening | Least-privilege tokens, elicitation confirmations with sealed `requestState`, injection defenses, secret handling and audit logging. |
| 17 | Testing and observability | Vitest tests in the Workers runtime, automated evals, logs/traces, `ARCHITECTURE.md` and `scripts/check-architecture.sh`. |
| 18 | Production deploy | Staging/production modes, smoke tests, cross-client testing plan and release checklist. |
| 19 | Generative UI dashboard | Intent-driven sales dashboard widget. |
| 20 | Billing and distribution | Stripe plans, usage limits and directory listing. |
| 21 | Capstone | **Stockroom Inventory**: a complete MCP app with suppliers, inventory products, stock levels and movements, purchase orders, receiving, reorder forms, dashboard widgets and multi-tenant auth/data isolation. |

## Architecture and stack

- **Runtime:** Cloudflare Workers with the Cloudflare CLI (`cf` 1.0) and Cloudflare's Vite plugin (steps 03–21; steps 01–02 use Wrangler).
- **MCP:** MCP SDK v2 (`@modelcontextprotocol/server`) with Cloudflare's stateless `createMcpHandler` from `agents/mcp/server`, exposed as Streamable HTTP at `/mcp`.
- **Validation:** Zod 4 schemas for tool inputs, outputs and structured content.
- **Auth:** Better Auth on Cloudflare D1, including the organization plugin for companies and roles.
- **Business data:** Neon serverless Postgres through Hyperdrive, with `org_id` on every business row, RLS `ENABLE` + `FORCE`, and a per-request tenant module. Enterprise tenants can be routed to a dedicated Neon database.
- **Search:** pgvector on Neon with `@cf/baai/bge-m3` embeddings from Workers AI.
- **UI:** React MCP Apps widgets built into self-contained `ui://` resources.
- **Background work:** Cloudflare Durable Objects, Queues, Workflows, Tasks and Events.
- **Payments:** Stripe test mode (steps 20–21).
- **Tests:** Vitest with Cloudflare's Vitest plugin, running tests in the Workers runtime.

## Live and demo overview

Each step deploys independently so earlier steps stay live while later steps are built:

- Pattern: `https://learn-mcp-step-NN.raziasohail1987.workers.dev/mcp` for steps 01–21.
- Capstone live endpoint: `https://learn-mcp-step-21.raziasohail1987.workers.dev/mcp`.
- Steps 04 onward use OAuth/Better Auth sign-in with seeded demo companies; steps 01–03 are simple demo servers.
- Demo passwords have been removed from this repository's `NOTES.md` files. Treat any previously deployed demo accounts as exposed and rotate or disable them.

Per-step implementation notes live in `step-NN-*/NOTES.md`; screenshots for Claude and ChatGPT are in the step folders as `claude.png` and `chatgpt.png`.

## Step 00–21 verification matrix

"CI" means the root GitHub Actions matrix runs that step's install, widget build (where present), typecheck and unit tests with **no external account, login or secrets**. The external services listed are for live development and deployment, not for CI.

| Step | Name | Implemented | CI Typecheck/Tests | External Deps |
| --- | --- | --- | --- | --- |
| 00 | Readiness Check | Yes (docs/checklist only) | N/A (no project) | None |
| 01 | Hello World | Yes | Yes — typecheck + Vitest | None in CI (local Miniflare); Cloudflare Workers for deploy |
| 02 | Tool Design | Yes | Yes — typecheck + Vitest | None in CI; Cloudflare Workers + KV for deploy |
| 03 | Resources and Prompts | Yes | Yes — typecheck + Vitest | None in CI; Cloudflare Workers + KV for deploy |
| 04 | Authentication (Better Auth + D1) | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV; Better Auth secret |
| 05 | Relational Databases (Neon) | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV; Neon Postgres; Better Auth secret |
| 06 | Neon Production (Hyperdrive + RLS) | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV + Hyperdrive; Neon Postgres; Better Auth secret |
| 07 | Multi-Tenancy | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV + 2 Hyperdrive configs; shared + dedicated Neon Postgres; Better Auth secret |
| 08 | Semantic Search (pgvector) | Yes | Yes — typecheck + Vitest | Same as 07 + Workers AI (`AI` binding) + pgvector on Neon; tests use deterministic `EMBEDDING_MODE=test` |
| 09 | Generative UI (MCP Apps) | Yes | Yes — widgets + typecheck + Vitest | Same as 08 + React widgets built into `ui://` resources |
| 10 | Skills over MCP | Yes | Yes — widgets + typecheck + Vitest | Same as 09 (no new binding) |
| 11 | Durable Objects | Yes | Yes — widgets + typecheck + Vitest | Same as 09 + Durable Objects (`USER_STATE`) |
| 12 | Queues | Yes | Yes — widgets + typecheck + Vitest | Same as 11 + Queues (`ORDER_IMPORTS` + DLQ) |
| 13 | Cloudflare Workflows | Yes | Yes — widgets + typecheck + Vitest | Same as 12 + Workflows (`SALES_REPORT`) |
| 14 | Tasks | Yes | Yes — widgets + typecheck + Vitest | Same as 13 (Tasks backed by the Workflow) |
| 15 | Events | Yes | Yes — widgets + typecheck + Vitest | Same as 13 + Events queue (`EVENTS_QUEUE` + DLQ) |
| 16 | Security Hardening | Yes | Yes — widgets + typecheck + Vitest | Same as 15 + `CONFIRMATION_SECRET`; security hardening |
| 17 | Testing & Observability | Yes | Yes — widgets + typecheck + Vitest | Same as 16 + logs/traces/evals; optional Anthropic API key for `npm run evals` |
| 18 | Deploy & Test | Yes | Yes — widgets + typecheck + Vitest | Same as 17 + staging/production deploy modes |
| 19 | Generative UI Dashboard | Yes | Yes — widgets + typecheck + Vitest | Same as 18 + dashboard widget |
| 20 | Billing & Distribution (Stripe) | Yes | Yes — widgets + typecheck + Vitest | Same as 19 + BillingUsage Durable Object + Stripe test mode secrets |
| 21 | Capstone (Stockroom Inventory) | Yes | Yes — widgets + typecheck + Vitest | Same as 20 + inventory schema and app features |

## External dependencies

- **Runs entirely locally / in CI (no account, login or secrets):** steps 01–21's CI entry points: `npm ci`, widget builds (steps 09–21), `npm run typecheck` (`wrangler types` or `cf workers types` + `tsc`), and `npx vitest run` (Workers runtime via Miniflare, `remoteBindings: false` and `EMBEDDING_MODE=test` where relevant). Step 00 is documentation only; steps 22–24 are exam preparation and have no Worker project.
- **Cloudflare account (live development and deploy only):** Workers for every step 01–21; Workers KV (`NOTES`, steps 02–21); D1 (`DB`, auth, steps 04–21); Hyperdrive (`HYPERDRIVE` and `HYPERDRIVE_DEDICATED`, steps 06–21); Workers AI (`AI`, steps 08–21); Durable Objects (`USER_STATE`, steps 11–21; `BILLING_USAGE`, steps 20–21); Queues (`ORDER_IMPORTS` + DLQ, steps 12–21; `EVENTS_QUEUE` + DLQ, steps 15–21); Workflows (`SALES_REPORT`, steps 13–21). No step uses an R2 binding.
- **Neon Postgres:** business database migrations in `step-NN/db/migrations/` from step 05; pgvector search from step 08; a second dedicated Neon database for enterprise tenants from step 07. Steps 06–21 reach Neon only through Hyperdrive; step 05 uses `DATABASE_URL` directly.
- **Secrets (never committed):** `BETTER_AUTH_SECRET` (steps 04–21), `CONFIRMATION_SECRET` (steps 16–21), and Stripe test-mode `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM` (steps 20–21). Database admin/connector URLs and `CONNECTOR_DB_PASSWORD` are needed only by migration, seed and live-database scripts (documented in each step's `.dev.vars.example` / `.env.example`).
- **Live-only suites, not run in CI:** `npm run test:db` (Neon), `npm run test:tenancy` (live database + `.dev.vars`), `npm run eval:retrieval` (Workers AI embeddings), `npm run evals` (optional `ANTHROPIC_API_KEY`), smoke tests and deploys.

## Verification

Verified locally during the repository cleanup:

- `step-21-capstone-mcp-app`:
  - `npm ci` — clean install, 0 vulnerabilities.
  - `npm run build:widgets` — 9 widgets built.
  - `npm run typecheck` — passed (`cf workers types`, `tsc`, widget tsconfig).
  - `npx vitest run` — **9 test files, 47/47 tests passed**.
  - `npm test` — unit tests run without requiring a local `.dev.vars`; tenancy and retrieval eval scripts are separate (`npm run test:tenancy`, `npm run eval:retrieval`).
- `step-01-hello-world`:
  - `npm ci` — clean install.
  - `npm test` — **2/2 tests passed**.

Root GitHub Actions CI (`.github/workflows/ci.yml`) runs:

1. **Repository hygiene:** required files, no tracked `.env`/`.dev.vars`, UTF-8 without BOM, no NUL or `U+FFFD`, LF line endings, secret-pattern scan (with placeholders and lockfile integrity hashes allowlisted), intentional `wrangler.jsonc` for steps 01–02 vs `cloudflare.config.ts` for steps 03–21, and sequential SQL migration naming/sequence in every migration directory.
2. **Steps 01–21 matrix (Node 22, `fail-fast: false`):** for each step, `npm ci`, `npm run build:widgets --if-present`, `npm run typecheck`, and `npx vitest run` (unit tests only; no `.dev.vars` or live databases). Every step reports its own result.

Run the same checks locally (Node 22+, from the repository root):

```bash
python scripts/ci_hygiene.py
for n in $(seq -w 1 21); do
  step=$(ls -d "step-${n}-"*)
  (cd "$step" && npm ci && npm run build:widgets --if-present && npm run typecheck && npx vitest run)
done
```

## Upstream bootcamp and license

- Upstream bootcamp: [panaversity/learn-mcp](https://github.com/panaversity/learn-mcp)
- Bootcamp guide and roadmap: [README.md](README.md)
- Submission and grading details: [SUBMITTING.md](SUBMITTING.md)
- Learner guides and reference docs: [docs/](docs/)
- License: [MIT](LICENSE) (Copyright 2026 Panaversity)

This fork is a student implementation of the bootcamp and keeps the upstream bootcamp-owned files unchanged.
