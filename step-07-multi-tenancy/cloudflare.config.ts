import { bindings, defineConfig } from "cf/config";

/**
 * Step 07's Cloudflare setup.
 *
 * Multi-tenancy: the shared business database is the default (Hyperdrive
 * HYPERDRIVE, caching disabled). Enterprise tenants route to their own
 * dedicated Neon database through HYPERDRIVE_DEDICATED (also caching disabled).
 * The tenant router picks the binding; tool code never knows which tier it uses.
 *
 * Secrets (BETTER_AUTH_SECRET) are declared here with no value. Values live in
 * `.dev.vars` locally and in `cf workers secrets` when deployed.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-07",
		// The day this step was created, in UTC.
		compatibilityDate: "2026-12-14",
		entrypoint: "src/index.ts",
		env: {
			// Auth data only (Better Auth tables). This step's own database.
			DB: bindings.d1({
				id: "e62b9565-2830-4621-98d0-72ca9d1a1f2c",
			}),
			// Tenant-scoped company settings cache (KV). Keys are built with tenantKey().
			SETTINGS_CACHE: bindings.kv({
				id: "0109eae97ae74c73afbd3f74ab64edb7",
			}),
			// Shared business database (default tier). Caching disabled so one
			// company can never receive another company's cached rows.
			HYPERDRIVE: bindings.hyperdrive({
				id: "403317d968c74010b2031bc21e42d3ac",
				dev: {
					connectionString:
						process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Dedicated enterprise database (separate Neon database). Same schema,
			// different Hyperdrive binding. Caching disabled.
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "a9b7ee5a251948baad33d0db57e698b9",
				dev: {
					connectionString:
						process.env
							.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Signs Better Auth's session tokens and OAuth state.
			BETTER_AUTH_SECRET: bindings.secret(),
			// Public URL of this Worker. Must match the deployed host exactly.
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-07.raziasohail1987.workers.dev"),
		},
	},
});