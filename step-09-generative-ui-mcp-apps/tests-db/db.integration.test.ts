import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "pg";
import { MIGRATIONS_TABLE, runMigrations } from "../db/migrate.ts";
import { createPgClient, withPgClient } from "../src/db.ts";

/**
 * These tests talk to a real Postgres database (the Neon `step-09-test`
 * branch, via TEST_DATABASE_URL), not a mock: a mock cannot tell you that your
 * SQL is wrong, that a constraint is missing, or that a migration would fail on
 * a fresh database.
 *
 * Run them with: npm run test:db
 */

const connectionString = process.env.TEST_DATABASE_URL ?? "";

const suffix = `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const probeTable = `migrator_probe_${suffix}`;
const failingTable = `migrator_fail_${suffix}`;
const migrationNames = [`0001_probe_${suffix}.sql`, `0002_probe_${suffix}.sql`];

test("TEST_DATABASE_URL is configured for a real Postgres branch", () => {
  assert.ok(
    connectionString.startsWith("postgres"),
    "TEST_DATABASE_URL must be set; run with --env-file=.dev.vars (npm run test:db does this).",
  );
});

test("connects to the test database and runs a query", async () => {
  const result = await withPgClient(connectionString, async (client) => {
    const one = await client.query<{ ok: number }>("select 1 as ok");
    const db = await client.query<{ name: string }>("select current_database() as name");
    return { ok: one.rows[0]?.ok, database: db.rows[0]?.name };
  });
  assert.equal(result.ok, 1);
  assert.ok(result.database, "current_database() should name the database");
});

test("every client this project opens carries an error listener", () => {
  const seen: Error[] = [];
  const guarded = createPgClient(connectionString, (error) => seen.push(error));

  // Simulate the case that matters: Neon drops an idle connection and
  // node-postgres emits 'error' on the client.
  const dropped = new Error("simulated dropped connection");
  guarded.emit("error", dropped);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.message, dropped.message);

  // Without a listener, the same event throws -- this is the crash the
  // listener prevents.
  const bare = new Client({ connectionString });
  assert.throws(() => bare.emit("error", dropped), /simulated dropped connection/);
});

test("applies numbered migrations once, in order, and records them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "learn-mcp-migrations-"));
  const [firstName, secondName] = migrationNames;
  assert.ok(firstName && secondName);

  await writeFile(
    join(dir, firstName),
    `create table ${probeTable} (id integer primary key, label text not null);
     insert into ${probeTable} (id, label) values (1, 'first');`,
    "utf8",
  );
  await writeFile(
    join(dir, secondName),
    `insert into ${probeTable} (id, label) values (2, 'second');`,
    "utf8",
  );

  try {
    const first = await withPgClient(connectionString, async (client) => {
      const result = await runMigrations(client, await load(dir));
      const rows = await client.query<{ id: number }>(`select id from ${probeTable} order by id`);
      const recorded = await client.query<{ name: string }>(
        `select name from ${MIGRATIONS_TABLE} where name = any($1::text[]) order by name`,
        [migrationNames],
      );
      return {
        applied: result.applied,
        skipped: result.skipped,
        ids: rows.rows.map((row) => row.id),
        recorded: recorded.rows.map((row) => row.name),
      };
    });

    assert.deepEqual(first.applied, migrationNames, "both migrations should apply in order");
    assert.deepEqual(first.skipped, []);
    assert.deepEqual(first.ids, [1, 2], "the second migration ran after the first");
    assert.deepEqual(first.recorded, migrationNames, "every applied file is recorded");

    // A second run must change nothing: that is what makes deploys repeatable.
    const second = await withPgClient(connectionString, async (client) => {
      const result = await runMigrations(client, await load(dir));
      const rows = await client.query<{ count: string }>(`select count(*) as count from ${probeTable}`);
      return { applied: result.applied, skipped: result.skipped, count: Number(rows.rows[0]?.count) };
    });

    assert.deepEqual(second.applied, [], "nothing is applied twice");
    assert.deepEqual(second.skipped, migrationNames);
    assert.equal(second.count, 2, "re-running did not duplicate rows");
  } finally {
    await withPgClient(connectionString, async (client) => {
      await client.query(`drop table if exists ${probeTable}`);
      await client.query(`delete from ${MIGRATIONS_TABLE} where name = any($1::text[])`, [migrationNames]);
    });
    await rm(dir, { recursive: true, force: true });
  }
});

test("refuses a migration file that changed after it was applied", async () => {
  const dir = await mkdtemp(join(tmpdir(), "learn-mcp-migrations-drift-"));
  const name = `0001_drift_${suffix}.sql`;
  const file = join(dir, name);

  try {
    await writeFile(file, `create table ${probeTable}_drift (id integer primary key);`, "utf8");
    await withPgClient(connectionString, async (client) => {
      await runMigrations(client, await load(dir));
    });

    // Editing an applied file is the mistake the checksum exists to catch.
    await writeFile(file, `create table ${probeTable}_drift (id bigint primary key);`, "utf8");
    await assert.rejects(
      withPgClient(connectionString, async (client) => {
        await runMigrations(client, await load(dir));
      }),
      /changed after it was applied/,
    );
  } finally {
    await withPgClient(connectionString, async (client) => {
      await client.query(`drop table if exists ${probeTable}_drift`);
      await client.query(`delete from ${MIGRATIONS_TABLE} where name = $1`, [name]);
    });
    await rm(dir, { recursive: true, force: true });
  }
});

test("a failing migration rolls back and is not recorded", async () => {
  const dir = await mkdtemp(join(tmpdir(), "learn-mcp-migrations-fail-"));
  const name = `0001_fail_${suffix}.sql`;

  try {
    await writeFile(
      join(dir, name),
      `create table ${failingTable} (id integer primary key);
       insert into ${failingTable} (id) values (1);
       select 1 / 0;`,
      "utf8",
    );

    await assert.rejects(
      withPgClient(connectionString, async (client) => {
        await runMigrations(client, await load(dir));
      }),
      /Migration .* failed/,
    );

    await withPgClient(connectionString, async (client) => {
      const table = await client.query<{ exists: boolean }>(
        `select to_regclass($1) is not null as exists`,
        [`public.${failingTable}`],
      );
      assert.equal(table.rows[0]?.exists, false, "the failed file should leave no table behind");
      const recorded = await client.query<{ count: string }>(
        `select count(*) as count from ${MIGRATIONS_TABLE} where name = $1`,
        [name],
      );
      assert.equal(Number(recorded.rows[0]?.count), 0, "a failed migration is not recorded");
    });
  } finally {
    await withPgClient(connectionString, async (client) => {
      await client.query(`drop table if exists ${failingTable}`);
      await client.query(`delete from ${MIGRATIONS_TABLE} where name = $1`, [name]);
    });
    await rm(dir, { recursive: true, force: true });
  }
});

/** Reads a migrations folder the same way scripts/migrate.ts does. */
async function load(dir: string) {
  const { readdir, readFile } = await import("node:fs/promises");
  const names = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort((a, b) => a.localeCompare(b));
  const migrations = [];
  for (const name of names) {
    migrations.push({ name, sql: await readFile(join(dir, name), "utf8") });
  }
  return migrations;
}
