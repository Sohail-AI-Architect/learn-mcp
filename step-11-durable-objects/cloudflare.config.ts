import { bindings, defineConfig, exports } from "cf/config";

/**
 * Step 11's Cloudflare setup.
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
 * Secrets (BETTER_AUTH_SECRET) are declared here with no value. Values live in
 * `.dev.vars` locally and in `cf workers secrets` when deployed.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-11",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		exports: {
			// SQLite-backed storage for the per-user UserState Durable Object.
			UserState: exports.durableObject({ storage: "sqlite" }),
		},
		env: {
			// Auth data only (Better Auth tables). This step's own database.
			DB: bindings.d1({
				id: "789e89b2-a3e8-409d-858f-87f68d91893b",
			}),
			// Tenant-scoped company settings cache (KV). Keys are built with tenantKey().
			SETTINGS_CACHE: bindings.kv({
				id: "76324eb8a8194b7595cbea7739d2219b",
			}),
			// Shared business database (default tier). Caching disabled so RLS always sees fresh rows.
			HYPERDRIVE: bindings.hyperdrive({
				id: "9950fd51c0e14736a3c718c2fbf5178c",
				dev: {
					connectionString:
						process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Dedicated business database (enterprise tier). Same schema, separate DB.
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "b8908848ad5649909dacae5d86566e54",
				dev: {
					connectionString:
						process.env
							.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Per-user state (draft orders + rate limits). Named by tenantObjectName().
			USER_STATE: bindings.durableObject({
				worker: "learn-mcp-step-11",
				exportName: "UserState",
			}),
			// Workers AI for embeddings (bge-m3, 1024 dims).
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-11.raziasohail1987.workers.dev"),
		},
	},
});