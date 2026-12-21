import { bindings, defineConfig, exports, triggers } from "cf/config";

/**
 * Step 12's Cloudflare setup.
 *
 * Multi-tenancy: the shared business database is the default (Hyperdrive
 * HYPERDRIVE, caching disabled). Enterprise tenants route to their own
 * dedicated Neon database through HYPERDRIVE_DEDICATED (also caching disabled).
 * The tenant router picks the binding; tool code never knows which tier it uses.
 *
 * AI binding provides Workers AI (bge-m3) for semantic search embeddings.
 *
 * USER_STATE is a Durable Object (one per signed-in user) holding draft orders
 * and a per-user rate-limit counter. The /mcp handler stays stateless.
 *
 * ORDER_IMPORTS is a Queue. The MCP tool enqueues import batches (producer) and
 * the same Worker consumes them in the background (consumer) with a dead-letter
 * queue for repeated failures.
 *
 * Secrets (BETTER_AUTH_SECRET) are declared here with no value. Values live in
 * `.dev.vars` locally and in `cf workers secrets` when deployed.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-12",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		exports: {
			// SQLite-backed storage for the per-user UserState Durable Object.
			UserState: exports.durableObject({ storage: "sqlite" }),
		},
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-12-order-imports",
				deadLetterQueue: "learn-mcp-step-12-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-12-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
		],
		env: {
			// Auth data only (Better Auth tables). This step's own database.
			DB: bindings.d1({
				id: "9f3b2514-3a5e-497f-9b7b-9d9e9f37effa",
			}),
			// Tenant-scoped company settings cache (KV). Keys are built with tenantKey().
			SETTINGS_CACHE: bindings.kv({
				id: "86a9448323024f58b68c47e764208158",
			}),
			// Shared business database (default tier). Caching disabled so RLS always sees fresh rows.
			HYPERDRIVE: bindings.hyperdrive({
				id: "9f4d4010abbb4f7d9720b2b250d64077",
				dev: {
					connectionString:
						process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Dedicated business database (enterprise tier). Same schema, separate DB.
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "f08302969271404583df16915009f03e",
				dev: {
					connectionString:
						process.env
							.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Per-user state (draft orders + rate limits). Named by tenantObjectName().
			USER_STATE: bindings.durableObject({
				worker: "learn-mcp-step-12",
				exportName: "UserState",
			}),
			// Background order-import queue (producer binding).
			ORDER_IMPORTS: bindings.queue({
				name: "learn-mcp-step-12-order-imports",
			}),
			// Workers AI for embeddings (bge-m3, 1024 dims).
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-12.raziasohail1987.workers.dev"),
		},
	},
});
