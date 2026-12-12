import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { Kysely, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler } from "kysely";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";

// CLI-only config for `npx auth generate`. Runtime auth lives in src/auth.ts.
const sqlite = new DatabaseSync(":memory:");
const db = new Kysely<any>({
  dialect: {
    createAdapter() { return new SqliteAdapter(); },
    createDriver() {
      return {
        async init() {},
        async acquireConnection() {
          return {
            async executeQuery(compiled: any) {
              const stmt = sqlite.prepare(compiled.sql);
              const isSelect = /^\s*(select|pragma)/i.test(compiled.sql);
              if (isSelect) return { rows: stmt.all(...(compiled.parameters as any[])) as any[] };
              const result = stmt.run(...(compiled.parameters as any[]));
              return { rows: [], numAffectedRows: BigInt(result.changes) };
            },
            async *streamQuery() { yield* []; },
          } as any;
        },
        async beginTransaction() { sqlite.exec("BEGIN"); },
        async commitTransaction() { sqlite.exec("COMMIT"); },
        async rollbackTransaction() { sqlite.exec("ROLLBACK"); },
        async releaseConnection() {},
        async destroy() { sqlite.close(); },
      } as any;
    },
    createIntrospector(db2: any) { return new SqliteIntrospector(db2); },
    createQueryCompiler() { return new SqliteQueryCompiler(); },
  },
});

export const auth = betterAuth({
  baseURL: "https://example.com",
  database: { db, type: "sqlite" },
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    mcp({ loginPage: "/sign-in", consentPage: "/consent", resource: "https://example.com/mcp" }),
    cimd({
      fetchClientMetadataResource: (async () => { throw new Error("CLI-only stub"); }) as any,
      metadataProfile: "mcp-2026-07-28",
    }),
    organization(),
  ],
});
