import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside the Workers runtime (workerd) through Miniflare, so the
// handler behaves the same way it does on Cloudflare. `config: true` reads the
// same cloudflare.config.ts that cf deploys, bindings included.
//
// tests-db/ is excluded on purpose: those tests talk to a real Postgres branch
// and run under Node (`npm run test:db`), not inside the Workers runtime.
//
// node-postgres is a CommonJS package whose extensionless requires workerd's
// module loader cannot follow. The workerd suite never opens a database
// connection, so `pg` is aliased to a stub that refuses to connect; the SQL
// itself is covered by the real-database suite. The deployed Worker bundles the
// real `pg` (confirmed by `cf build`).
const pgStub = fileURLToPath(new URL("./tests/stubs/pg.ts", import.meta.url));

export default defineConfig({
  plugins: [cloudflareTest({ config: true })],
  resolve: {
    alias: [{ find: /^pg$/, replacement: pgStub }],
  },
  test: {
    exclude: ["**/node_modules/**", "**/dist/**", "tests-db/**", "test/tenancy/**"],
  },
});
