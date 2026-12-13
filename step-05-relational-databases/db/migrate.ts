import { createHash } from "node:crypto";
import type { Client } from "pg";

/**
 * A deliberately small migration runner, so a learner can read every line.
 *
 * Rules it enforces:
 * - Files are applied once, in filename order (0001_, 0002_, ...).
 * - Every applied file is recorded in schema_migrations with a checksum.
 * - A file that changed after it was applied is refused, because the database
 *   no longer matches the file and the next environment would diverge.
 * - Each file runs inside its own transaction: either the whole file applies or
 *   none of it does.
 */

export const MIGRATIONS_TABLE = "schema_migrations";

export type Migration = { name: string; sql: string };

export type RunResult = { applied: string[]; skipped: string[] };

type AppliedRow = { name: string; checksum: string };

export function checksumOf(sql: string): string {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}

export async function ensureMigrationsTable(client: Client): Promise<void> {
  await client.query(`
    create table if not exists ${MIGRATIONS_TABLE} (
      name text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    )
  `);
}

async function appliedMigrations(client: Client): Promise<Map<string, string>> {
  const result = await client.query<AppliedRow>(
    `select name, checksum from ${MIGRATIONS_TABLE}`,
  );
  return new Map(result.rows.map((row) => [row.name, row.checksum]));
}

export async function runMigrations(
  client: Client,
  migrations: Migration[],
  log: (line: string) => void = () => {},
): Promise<RunResult> {
  await ensureMigrationsTable(client);
  const applied = await appliedMigrations(client);
  const result: RunResult = { applied: [], skipped: [] };

  for (const migration of migrations) {
    const checksum = checksumOf(migration.sql);
    const previous = applied.get(migration.name);

    if (previous !== undefined) {
      if (previous !== checksum) {
        throw new Error(
          `Migration ${migration.name} changed after it was applied. ` +
            "Add a new numbered migration instead of editing an applied one.",
        );
      }
      result.skipped.push(migration.name);
      continue;
    }

    log(`applying ${migration.name}`);
    await client.query("begin");
    try {
      await client.query(migration.sql);
      await client.query(
        `insert into ${MIGRATIONS_TABLE} (name, checksum) values ($1, $2)`,
        [migration.name, checksum],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw new Error(
        `Migration ${migration.name} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    result.applied.push(migration.name);
  }

  return result;
}
