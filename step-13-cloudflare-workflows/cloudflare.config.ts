import { bindings, defineConfig, exports, triggers } from "cf/config";

/**
 * Step 13's Cloudflare setup.
 *
 * Multi-tenancy: the shared business database is the default (Hyperdrive
 * HYPERDRIVE, caching disabled). Enterprise tenants route to their own
 * dedicated Neon database through HYPERDRIVE_DEDICATED (also caching disabled).
 *
 * AI binding provides Workers AI (bge-m3) for semantic search embeddings.
 *
 * USER_STATE is a Durable Object (one per signed-in user) holding draft orders
 * and a per-user rate-limit counter. The /mcp handler stays stateless.
 *
 * ORDER_IMPORTS is a Queue (producer+consumer in same Worker) kept from Step 12.
 *
 * SALES_REPORT is a Workflow (durable report job) started/checked/approved by MCP tools.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-13",
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		exports: {
			// SQLite-backed storage for the per-user UserState Durable Object.
			UserState: exports.durableObject({ storage: "sqlite" }),
			// Durable sales-report job (Cloudflare Workflows).
			SalesReportWorkflow: exports.workflow({ name: "learn-mcp-step-13-sales-report" }),
		},
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-13-order-imports",
				deadLetterQueue: "learn-mcp-step-13-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-13-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
		],
		env: {
			// Auth data only (Better Auth tables). This step's own database.
			DB: bindings.d1({
				id: "a78aed7e-28d2-4337-9885-256f44600286",
			}),
			// Tenant-scoped company settings cache (KV). Keys are built with tenantKey().
			SETTINGS_CACHE: bindings.kv({
				id: "39cc24002521488885ca16f8bee4986f",
			}),
			// Shared business database (default tier). Caching disabled so RLS always sees fresh rows.
			HYPERDRIVE: bindings.hyperdrive({
				id: "556f4b33c6314d74a5e0bcc1debbe195",
				dev: {
					connectionString:
						process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Dedicated business database (enterprise tier). Same schema, separate DB.
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "bfb55e8113a2460caec3d500c1f39cd8",
				dev: {
					connectionString:
						process.env
							.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Per-user state (draft orders + rate limits). Named by tenantObjectName().
			USER_STATE: bindings.durableObject({
				worker: "learn-mcp-step-13",
				exportName: "UserState",
			}),
			// Background order-import queue (producer binding).
			ORDER_IMPORTS: bindings.queue({
				name: "learn-mcp-step-13-order-imports",
			}),
			// Durable report Workflow (binding used by MCP tools).
			SALES_REPORT: bindings.workflow({
				name: "learn-mcp-step-13-sales-report",
				worker: "learn-mcp-step-13",
				exportName: "SalesReportWorkflow",
			}),
			// Workers AI for embeddings (bge-m3, 1024 dims).
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-13.raziasohail1987.workers.dev"),
		},
	},
});
