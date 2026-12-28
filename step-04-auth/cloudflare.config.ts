import { bindings, defineConfig } from "cf/config";

/**
 * The Worker's whole Cloudflare setup in one typed file: a wrong binding shape
 * now fails the type checker, where wrangler.jsonc would have accepted it.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		// The day this step was created, in UTC: the newest runtime behaviour its
		// tests have run against.
		compatibilityDate: "2026-12-11",
		entrypoint: "src/index.ts",
		env: {
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-04.raziasohail1987.workers.dev"),
			// This step's own namespace (learn-mcp-step-04-notes). An earlier
			// step keeps its own, so notes written while testing this step never
			// appear in the step 03 server that is still deployed and graded.
			NOTES: bindings.kv({
				id: "546279697c7b460192101bc0da5f9aae",
			}),
			// Auth data only (Better Auth tables). Each step gets its own D1
			// database so earlier graded steps keep working.
			DB: bindings.d1({
				id: "abfef383-8e93-41fc-b7be-44161e9e99f2",
			}),
		},
	},
});
