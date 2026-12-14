import { bindings, defineConfig } from "cf/config";

/**
 * Step 08's Cloudflare setup.
 *
 * Multi-tenancy: the shared business database is the default (Hyperdrive
 * HYPERDRIVE, caching disabled). Enterprise tenants route to their own
 * dedicated Neon database through HYPERDRIVE_DEDICATED (also caching disabled).
 * The tenant router picks the binding; tool code never knows which tier it uses.
 *
 * AI binding provides Workers AI (bge-m3) for semantic search embeddings.
 *
 * Secrets (BETTER_AUTH_SECRET) are declared here with no value. Values live in
 * `.dev.vars` locally and in `cf workers secrets` when deployed.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-08",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-14",
		entrypoint: "src/index.ts",
		env: {
			// Auth data only (Better Auth tables). This step's own database.
			DB: bindings.d1({
				id: "4857d1a0-7404-436d-8526-3c39171e1ef0",
			}),
			// Tenant-scoped company settings cache (KV). Keys are built with tenantKey().
			SETTINGS_CACHE: bindings.kv({
				id: "495d7d29bede45769455bbc2bc4e8c6b",
			}),
			// Shared business database (default tier). Caching disabled so one
			// company can never receive another company's cached rows.
			HYPERDRIVE: bindings.hyperdrive({
				id: "b43d54a22eae4ce4a24d7c9cff314a3f",
				dev: {
					connectionString:
						process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Dedicated enterprise database (separate Neon database). Same schema,
			// different Hyperdrive binding. Caching disabled.
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "e35dac8c9914495bb5b369b99982ad80",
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
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-08.raziasohail1987.workers.dev"),
		},
	},
});