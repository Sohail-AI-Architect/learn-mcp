import { bindings, defineConfig } from "cf/config";

/**
 * The Worker's whole Cloudflare setup in one typed file: a wrong binding shape
 * now fails the type checker, where wrangler.jsonc would have accepted it.
 */
export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		// The day this step was created, in UTC: the newest runtime behaviour its
		// tests have run against.
		compatibilityDate: "2026-12-11",
		entrypoint: "src/index.ts",
		env: {
			// This step's own namespace (learn-mcp-step-03-notes). An earlier
			// step keeps its own, so notes written while testing this step never
			// appear in the step 02 server that is still deployed and graded.
			NOTES: bindings.kv({
				id: "41b4bdaa84b84c718f45516906f72f63",
			}),
		},
	},
});
