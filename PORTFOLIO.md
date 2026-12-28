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

Open a step number for its setup, environment and verification commands. CI checks the readiness records, lockfiles and Worker builds. The live [staging probe](STAGING.md) requires an isolated deployment.

| Step | Name | Implemented | CI Typecheck/Tests | External Deps |
| --- | --- | --- | --- | --- |
| [00](step-00-readiness-check/verification/README.md) | Readiness Check | Yes (docs/checklist only) | Seven checks and two self-tests | None |
| [01](step-01-hello-world/verification/README.md) | Hello World | Yes | Yes — typecheck + Vitest | None in CI (local Miniflare); Cloudflare Workers for deploy |
| [02](step-02-tool-design/verification/README.md) | Tool Design | Yes | Yes — typecheck + Vitest | None in CI; Cloudflare Workers + KV for deploy |
| [03](step-03-resources-and-prompts/verification/README.md) | Resources and Prompts | Yes | Yes — typecheck + Vitest | None in CI; Cloudflare Workers + KV for deploy |
| [04](step-04-auth/verification/README.md) | Authentication (Better Auth + D1) | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV; Better Auth secret |
| [05](step-05-relational-databases/verification/README.md) | Relational Databases (Neon) | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV; Neon Postgres; Better Auth secret |
| [06](step-06-neon-production/verification/README.md) | Neon Production (Hyperdrive + RLS) | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV + Hyperdrive; Neon Postgres; Better Auth secret |
| [07](step-07-multi-tenancy/verification/README.md) | Multi-Tenancy | Yes | Yes — typecheck + Vitest | Cloudflare Workers + D1 + KV + 2 Hyperdrive configs; shared + dedicated Neon Postgres; Better Auth secret |
| [08](step-08-semantic-search-pgvector/verification/README.md) | Semantic Search (pgvector) | Yes | Yes — typecheck + Vitest | Same as 07 + Workers AI (`AI` binding) + pgvector on Neon; tests use deterministic `EMBEDDING_MODE=test` |
| [09](step-09-generative-ui-mcp-apps/verification/README.md) | Generative UI (MCP Apps) | Yes | Yes — widgets + typecheck + Vitest | Same as 08 + React widgets built into `ui://` resources |
| [10](step-10-skills-over-mcp/verification/README.md) | Skills over MCP | Yes | Yes — widgets + typecheck + Vitest | Same as 09 (no new binding) |
| [11](step-11-durable-objects/verification/README.md) | Durable Objects | Yes | Yes — widgets + typecheck + Vitest | Same as 09 + Durable Objects (`USER_STATE`) |
| [12](step-12-queues/verification/README.md) | Queues | Yes | Yes — widgets + typecheck + Vitest | Same as 11 + Queues (`ORDER_IMPORTS` + DLQ) |
| [13](step-13-cloudflare-workflows/verification/README.md) | Cloudflare Workflows | Yes | Yes — widgets + typecheck + Vitest | Same as 12 + Workflows (`SALES_REPORT`) |
| [14](step-14-tasks/verification/README.md) | Tasks | Yes | Yes — widgets + typecheck + Vitest | Same as 13 (Tasks backed by the Workflow) |
| [15](step-15-events/verification/README.md) | Events | Yes | Yes — widgets + typecheck + Vitest | Same as 13 + Events queue (`EVENTS_QUEUE` + DLQ) |
| [16](step-16-security-hardening/verification/README.md) | Security Hardening | Yes | Yes — widgets + typecheck + Vitest | Same as 15 + `CONFIRMATION_SECRET`; security hardening |
| [17](step-17-testing-and-observability/verification/README.md) | Testing & Observability | Yes | Yes — widgets + typecheck + Vitest | Same as 16 + logs/traces/evals; optional Anthropic API key for `npm run evals` |
| [18](step-18-deploy-and-test/verification/README.md) | Deploy & Test | Yes | Yes — widgets + typecheck + Vitest | Same as 17 + staging/production deploy modes |
| [19](step-19-generative-ui-dashboard/verification/README.md) | Generative UI Dashboard | Yes | Yes — widgets + typecheck + Vitest | Same as 18 + dashboard widget |
| [20](step-20-billing-and-distribution/verification/README.md) | Billing & Distribution (Stripe) | Yes | Yes — widgets + typecheck + Vitest | Same as 19 + BillingUsage Durable Object + Stripe test mode secrets |
| [21](step-21-capstone-mcp-app/verification/README.md) | Capstone (Stockroom Inventory) | Yes | Yes — widgets + typecheck + Vitest | Same as 20 + inventory schema and app features |

## External dependencies

- **CI** checks every tracked step lockfile, builds the Workers, runs unit tests, and verifies migrations, tenant boundaries and retrieval where present. No cloud login is needed.
- **Cloudflare account (live development and deploy only):** Workers for every step 01–21; Workers KV (`NOTES`, steps 02–21); D1 (`DB`, auth, steps 04–21); Hyperdrive (`HYPERDRIVE` and `HYPERDRIVE_DEDICATED`, steps 06–21); Workers AI (`AI`, steps 08–21); Durable Objects (`USER_STATE`, steps 11–21; `BILLING_USAGE`, steps 20–21); Queues (`ORDER_IMPORTS` + DLQ, steps 12–21; `EVENTS_QUEUE` + DLQ, steps 15–21); Workflows (`SALES_REPORT`, steps 13–21). No step uses an R2 binding.
- **Neon Postgres:** business database migrations in `step-NN/db/migrations/` from step 05; pgvector search from step 08; a second dedicated Neon database for enterprise tenants from step 07. Steps 06–21 reach Neon only through Hyperdrive; step 05 uses `DATABASE_URL` directly.
- **Secrets (never committed):** `BETTER_AUTH_SECRET` (steps 04–21), `CONFIRMATION_SECRET` (steps 16–21), and Stripe test-mode `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM` (steps 20–21). Database admin/connector URLs and `CONNECTOR_DB_PASSWORD` are needed only by migration, seed and live-database scripts (documented in each step's `.dev.vars.example` / `.env.example`).
- Model agreement, external clients, deployed resources and payment providers need separate test environments. CI exercises the database suites on local containers.

## Verification

Use the [Actions results](https://github.com/Sohail-AI-Architect/learn-mcp/actions/workflows/ci.yml) for commit-specific pass counts.

From the repository root, run `python3 scripts/check_steps.py`, `python3 scripts/ci_hygiene.py` and `node --test scripts/staging-smoke.test.mjs`. Then follow each step link above. Steps 05–21 use Docker for dedicated integration tests. Steps 17–21 also check prompt expectations against the authenticated catalog and compare SQL results with independent sales fixtures.

## Upstream bootcamp and license

- Upstream bootcamp: [panaversity/learn-mcp](https://github.com/panaversity/learn-mcp)
- Bootcamp guide and roadmap: [README.md](README.md)
- Submission and grading details: [SUBMITTING.md](SUBMITTING.md)
- Learner guides and reference docs: [docs/](docs/)
- License: [MIT](LICENSE) (Copyright 2026 Panaversity)

This fork is a student implementation of the bootcamp and keeps the upstream bootcamp-owned files unchanged.
