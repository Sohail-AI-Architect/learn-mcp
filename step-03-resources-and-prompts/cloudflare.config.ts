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
			// TODO(step-03): this is still step 02's namespace, kept only until
			// phase 4 creates learn-mcp-step-03-notes. Replace the id before
			// deploying, so the two steps never share notes.
			NOTES: bindings.kv({
				id: "365c5eb9d7a14f1d9715a1dbbbb69dbd",
			}),
		},
	},
});
