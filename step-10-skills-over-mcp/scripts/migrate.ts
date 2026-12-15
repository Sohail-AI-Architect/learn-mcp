import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runMigrations, type Migration } from "../db/migrate.ts";
import { withPgClient } from "../src/db.ts";

/**
 * Runs the numbered SQL files in db/migrations against one database.
 *
 * Usage:
 *   npm run db:migrate                     # DATABASE_URL_ADMIN (the dev branch, owner role)
 *   npm run db:migrate:test                # TEST_DATABASE_URL (the test branch, owner role)
 *   node --env-file=.dev.vars scripts/migrate.ts --env DATABASE_URL_ADMIN --dir db/migrations
 *
 * The connection string is read from the environment --env names, because
 * `--env-file=.dev.vars` has already loaded it. It is never printed.
 *
 * Migrations run as the owner role, never the connector: they create and alter
 * objects, which is exactly what the connector is not allowed to do.
 */

type Options = { envName: string; dir: string };

function parseArgs(argv: string[]): Options {
  let envName = "DATABASE_URL_ADMIN";
  let dir = "db/migrations";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--env") {
      const value = argv[++i];
      if (!value) throw new Error("--env needs a variable name, for example --env TEST_DATABASE_URL");
      envName = value;
    } else if (arg === "--dir") {
      const value = argv[++i];
      if (!value) throw new Error("--dir needs a folder path, for example --dir db/migrations");
      dir = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { envName, dir };
}

async function loadMigrations(dir: string): Promise<Migration[]> {
  const absolute = resolve(dir);
  const files = (await readdir(absolute))
    .filter((name) => name.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));
  const migrations: Migration[] = [];
  for (const name of files) {
    migrations.push({ name, sql: await readFile(join(absolute, name), "utf8") });
  }
  return migrations;
}

async function main(): Promise<void> {
  const { envName, dir } = parseArgs(process.argv.slice(2));
  const connectionString = process.env[envName];
  if (!connectionString) {
    throw new Error(
      `${envName} is not set. Put it in .dev.vars and run with --env-file=.dev.vars, ` +
        "or export it in the shell that runs this command.",
    );
  }

  const migrations = await loadMigrations(dir);
  console.log(`Found ${migrations.length} migration file(s) in ${dir}.`);

  const result = await withPgClient(connectionString, (client) =>
    runMigrations(client, migrations, (line) => console.log(line)),
  );

  console.log(
    `Applied ${result.applied.length}, already up to date ${result.skipped.length}.`,
  );
  if (result.applied.length > 0) console.log(`New: ${result.applied.join(", ")}`);
}

main().catch((error: unknown) => {
  // A clear message and a non-zero exit code; the connection string stays out.
  console.error(`Migration run failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
