import { bindings, defineConfig } from "cf/config";

/**
 * Step 09's Cloudflare setup.
 *
 * Multi-tenancy: the shared business database is the default (Hyperdrive
 * HYPERDRIVE, caching disabled). Enterprise tenants route to their own
 * dedicated Neon database through HYPERDRIVE_DEDICATED (also caching disabled).
 * The tenant router picks the binding; tool code never knows which tier it uses.
 *
 * AI binding provides Workers AI (bge-m3) for semantic search embeddings used by
 * the policy and product tools the widgets sit on.
 *
 * Secrets (BETTER_AUTH_SECRET) are declared here with no value. Values live in
 * `.dev.vars` locally and in `cf workers secrets` when deployed.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-09",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		env: {
			// Auth data only (Better Auth tables). This step's own database.
			DB: bindings.d1({
				id: "e5a6913c-bb7c-476b-9c58-391eb1401214",
			}),
			// Tenant-scoped company settings cache (KV). Keys are built with tenantKey().
			SETTINGS_CACHE: bindings.kv({
				id: "624228bd9e1a4f6b839588485a5d4c4a",
			}),
			// Shared business database (default tier). Caching disabled so one
			// company can never receive another company's cached rows.
			HYPERDRIVE: bindings.hyperdrive({
				id: "4894744b68914960ba746372fbefc6d7",
				dev: {
					connectionString:
						process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Dedicated enterprise database (separate Neon database). Same schema,
			// different Hyperdrive binding. Caching disabled.
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "2d49a5ce426b472abd426b8aa9683659",
				dev: {
					connectionString:
						process.env
							.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Workers AI for embeddings (bge-m3, 1024 dimensions).
			AI: bindings.ai(),
			// Signs Better Auth's session tokens and OAuth state.
			BETTER_AUTH_SECRET: bindings.secret(),
			// Public URL of this Worker. Must match the deployed host exactly.
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-09.raziasohail1987.workers.dev"),
		},
	},
});
