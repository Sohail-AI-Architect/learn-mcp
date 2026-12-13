import { bindings, defineConfig } from "cf/config";

/**
 * The Worker's whole Cloudflare setup in one typed file: a wrong binding shape
 * now fails the type checker, where wrangler.jsonc would have accepted it.
 *
 * Secrets are declared here too (`bindings.secret()`), with no value. The value
 * only ever lives in `.dev.vars` locally and in `cf workers secrets` when
 * deployed, and declaring them is what makes local `cf dev` load them at all:
 * a variable that is not declared above never reaches the Worker.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-05",
		// The day this step was created, in UTC: the newest runtime behaviour its
		// tests have run against.
		compatibilityDate: "2026-12-13",
		entrypoint: "src/index.ts",
		env: {
			// Auth data only (Better Auth tables). This step's own database, so
			// earlier graded steps keep working and keep their sign-ins.
			DB: bindings.d1({
				id: "f66c2ed4-9da4-4aa3-83c4-ad7f266f31fe",
			}),
			// The KV notes store from steps 2 to 4 is gone: this step replaces
			// notes with sales data in Neon Postgres.
			// The Neon connection string for the branch this deployment reads.
			DATABASE_URL: bindings.secret(),
			// Signs Better Auth's session tokens and OAuth state.
			BETTER_AUTH_SECRET: bindings.secret(),
			// The public URL of this Worker. Better Auth builds its discovery
			// metadata and OAuth redirects from it, so it must match the deployed
			// host exactly. Not a secret: it is in the URL users connect to.
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-05.raziasohail1987.workers.dev"),
		},
	},
});
