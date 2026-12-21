# Portfolio: Stockroom MCP Apps — CCDV-F Bootcamp Part I

This repository is my completed fork of the [Panaversity CCDV-F Bootcamp Part I](https://github.com/panaversity/learn-mcp): a hands-on build of **Stockroom's** multi-tenant remote MCP server and MCP Apps, step by step, on Cloudflare Workers.

The bootcamp's upstream material (`README.md`, `AGENTS.md`, `SUBMITTING.md`, `RANKING.md`, step READMEs and `docs/`) stays intact so the fork can still sync with the upstream bootcamp. This page is a portfolio index for the implementation work in this fork.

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

1. **Repository hygiene:** required files, no tracked `.env`/`.dev.vars`, UTF-8 without BOM, no NUL or `U+FFFD`, LF line endings, and a secret-pattern scan (with placeholders and lockfile integrity hashes allowlisted).
2. **Capstone:** Node 22 install, widget build, typecheck and `npx vitest run`.

Run the same checks locally:

```bash
python scripts/ci_hygiene.py
cd step-21-capstone-mcp-app
npm ci
npm run build:widgets
npm run typecheck
npx vitest run
```

## Upstream bootcamp and license

- Upstream bootcamp: [panaversity/learn-mcp](https://github.com/panaversity/learn-mcp)
- Bootcamp guide and roadmap: [README.md](README.md)
- Submission and grading details: [SUBMITTING.md](SUBMITTING.md)
- Learner guides and reference docs: [docs/](docs/)
- License: [MIT](LICENSE) (Copyright 2026 Panaversity)

This fork is a student implementation of the bootcamp and keeps the upstream bootcamp-owned files unchanged.
