import { bindings, defineConfig } from "cf/config";

/**
 * The Worker's whole Cloudflare setup in one typed file: a wrong binding shape
 * now fails the type checker, where wrangler.jsonc would have accepted it.
 *
 * Secrets are declared here too (`bindings.secret()`), with no value. The value
 * only ever lives in `.dev.vars` locally and in `cf workers secrets` when
 * deployed, and declaring them is what makes local `cf dev` load them at all:
 * a variable that is not declared above never reaches the Worker.
 *
 * The business database has no connection string here at all: the Worker asks
 * Hyperdrive for one (`env.HYPERDRIVE.connectionString`). Deployed, that is the
 * pooled production connection. Locally, `cf dev` reads the development
 * branch's connection string from CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE
 * in the git-ignored `.env`, so no password lands in this committed file.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-06",
		// The day this step was created, in UTC: the newest runtime behaviour its
		// tests have run against.
		compatibilityDate: "2026-12-14",
		entrypoint: "src/index.ts",
		env: {
			// Auth data only (Better Auth tables). This step's own database, so
			// earlier graded steps keep working and keep their sign-ins.
			DB: bindings.d1({
				id: "b7a6eb18-68fc-4113-93f3-44289dd01a02",
			}),
			// The KV notes store from steps 2 to 4 is gone: this step replaces
			// notes with sales data in Neon Postgres.
			// Pooled access to the business database. Cloudflare opens and reuses
			// the Postgres connections; the Worker gets one connection string per
			// request. This points at the *production* Hyperdrive config; local
			// `cf dev` uses the development branch through the dev connection
			// string below. Query caching is off on both configs, because a cache
			// keyed on query text alone could hand one company another's rows.
			//
			// The dev connection string comes from the git-ignored `.env`, so no
			// password is committed. The placeholder only keeps local tooling
			// (vitest needs a dev value to start) and a fresh clone working; it is
			// never a real database.
			HYPERDRIVE: bindings.hyperdrive({
				id: "7b65e185bbcf41b99d14515ba88be0f5",
				dev: {
					connectionString:
						process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
						"postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable",
				},
			}),
			// Signs Better Auth's session tokens and OAuth state.
			BETTER_AUTH_SECRET: bindings.secret(),
			// The public URL of this Worker. Better Auth builds its discovery
			// metadata and OAuth redirects from it, so it must match the deployed
			// host exactly. Not a secret: it is in the URL users connect to.
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-06.raziasohail1987.workers.dev"),
		},
	},
});
