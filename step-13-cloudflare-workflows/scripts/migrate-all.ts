import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runMigrations, type Migration } from "../db/migrate.ts";
import { withPgClient } from "../src/db.ts";

/**
 * Runs migrations across EVERY tenant database (shared + dedicated).
 *
 * Usage:
 *   npm run db:migrate:all          # uses default env names below
 *
 * Env vars (owner/admin URLs, never connector):
 *   DATABASE_URL_ADMIN, TEST_DATABASE_URL, PROD_DATABASE_URL_ADMIN  (shared)
 *   DATABASE_URL_ADMIN_DEDICATED, TEST_DATABASE_URL_DEDICATED, PROD_DATABASE_URL_ADMIN_DEDICATED (dedicated)
 */
const DEFAULT_TARGETS = [
  "DATABASE_URL_ADMIN",
  "TEST_DATABASE_URL",
  "PROD_DATABASE_URL_ADMIN",
  "DATABASE_URL_ADMIN_DEDICATED",
  "TEST_DATABASE_URL_DEDICATED",
  "PROD_DATABASE_URL_ADMIN_DEDICATED",
];

async function loadMigrations(dir: string): Promise<Migration[]> {
  const absolute = resolve(dir);
  const files = (await readdir(absolute)).filter((name) => name.endsWith(".sql")).sort((a, b) => a.localeCompare(b));
  const migrations: Migration[] = [];
  for (const name of files) migrations.push({ name, sql: await readFile(join(absolute, name), "utf8") });
  return migrations;
}

async function main(): Promise<void> {
  const dir = process.argv[2] === "--dir" ? (process.argv[3] ?? "db/migrations") : "db/migrations";
  const targets = process.argv.slice(2).filter((a) => a !== "--dir" && a !== dir);
  const envNames = targets.length > 0 ? targets : DEFAULT_TARGETS;
  const migrations = await loadMigrations(dir);
  console.log(`Found ${migrations.length} migration file(s). Targets: ${envNames.join(", ")}`);

  let ok = 0;
  for (const envName of envNames) {
    const connectionString = process.env[envName];
    if (!connectionString) {
      console.log(`SKIP ${envName} (not set)`);
      continue;
    }
    console.log(`\n==> ${envName}`);
    const result = await withPgClient(connectionString, (client) =>
      runMigrations(client, migrations, (line) => console.log(`  ${line}`)),
    );
    console.log(`  applied=${result.applied.length} skipped=${result.skipped.length}`);
    ok++;
  }
  console.log(`\nDone. Migrated ${ok} database(s).`);
}

main().catch((error: unknown) => {
  console.error(`Migration run failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});