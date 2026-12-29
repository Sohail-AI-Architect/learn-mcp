import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside the Workers runtime (workerd) through Miniflare, so the
// handler behaves the same way it does on Cloudflare. `config: true` reads the
// same cloudflare.config.ts that cf deploys, bindings included.
//
// remoteBindings: false keeps Workers AI and other remote bindings local/stubbed
// so unit tests and CI need no network and no Cloudflare login. EMBEDDING_MODE=test
// selects the deterministic embedder (no AI call).
//
// tests-db/ is excluded on purpose: those tests talk to a real Postgres branch
// and run under Node (`npm run test:db`), not inside the Workers runtime.
const pgStub = fileURLToPath(new URL("./tests/stubs/pg.ts", import.meta.url));

export default defineConfig({
  plugins: [cloudflareTest({ config: true, remoteBindings: false, miniflare: { bindings: { EMBEDDING_MODE: "test" } } })],
  resolve: {
    alias: [{ find: /^pg$/, replacement: pgStub }],
  },
  test: {
    // The operator suite uses node:test and the local filesystem in the CI readiness job.
    exclude: ["scripts/staging-control.test.mjs", "**/node_modules/**", "**/dist/**", "tests-db/**", "test/tenancy/**"],
  },
});