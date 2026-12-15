/// <reference types="@cloudflare/vitest-plugin/types" />

declare module "cloudflare:test" {
  export const env: Env;
  export function applyD1Migrations(
    db: D1Database,
    migrations: { name: string; queries: string[] }[],
    migrationsTableName?: string,
  ): Promise<void>;
}
