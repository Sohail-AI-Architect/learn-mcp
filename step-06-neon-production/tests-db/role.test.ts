import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { withPgClient } from "../src/db.ts";

/**
 * The connector role's attributes and rights, read from the database's own
 * catalog on the `step-06-test` branch.
 *
 * Why this test exists: the whole step leans on row-level security, and a role
 * that carries BYPASSRLS skips every policy silently. A role made in the Neon
 * console or API joins neon_superuser and gets exactly that, so the role is
 * created in SQL (db/migrations/0006_connector_role.sql). This test fails
 * loudly if the role ever drifts: bypassrls, superuser, membership of a
 * bypassing role, DDL rights, or the TRUNCATE right (row-level security does not
 * apply to TRUNCATE).
 *
 * Run with `npm run test:db` after `npm run db:migrate:test`.
 */

const connectionString = process.env.TEST_DATABASE_URL ?? "";
const role = "learn_mcp_connector";

async function one<T extends Record<string, unknown>>(
  client: Client,
  sql: string,
  params: unknown[] = [],
): Promise<T> {
  const result = await client.query(sql, params);
  assert.equal(result.rows.length, 1, `expected one row from: ${sql}`);
  return result.rows[0] as T;
}

test("TEST_DATABASE_URL is configured for a real Postgres database", () => {
  assert.ok(connectionString, "TEST_DATABASE_URL is not set. Run with --env-file=.dev.vars.");
});

test(`the ${role} role exists and cannot bypass row-level security`, async () => {
  await withPgClient(connectionString, async (client) => {
    const attributes = await one<{
      rolcanlogin: boolean;
      rolbypassrls: boolean;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolinherit: boolean;
    }>(
      client,
      `select rolcanlogin, rolbypassrls, rolsuper, rolcreatedb, rolcreaterole, rolinherit
         from pg_roles
        where rolname = $1`,
      [role],
    );

    assert.equal(attributes.rolcanlogin, true, `${role} must be able to log in`);
    assert.equal(
      attributes.rolbypassrls,
      false,
      `${role} has BYPASSRLS, so every row-level security policy would be skipped`,
    );
    assert.equal(attributes.rolsuper, false, `${role} must not be a superuser`);
    assert.equal(attributes.rolcreatedb, false, `${role} must not create databases`);
    assert.equal(attributes.rolcreaterole, false, `${role} must not create roles`);
    assert.equal(attributes.rolinherit, false, `${role} must not inherit another role's rights`);
  });
});

test(`the ${role} role inherits no bypassing role`, async () => {
  await withPgClient(connectionString, async (client) => {
    const result = await client.query<{ parent: string; byp: boolean }>(
      `select parent.rolname as parent, parent.rolbypassrls or parent.rolsuper as byp
         from pg_auth_members m
         join pg_roles parent on parent.oid = m.roleid
         join pg_roles member on member.oid = m.member
        where member.rolname = $1`,
      [role],
    );
    const bypassing = result.rows.filter((row) => row.byp).map((row) => row.parent);
    assert.deepEqual(
      bypassing,
      [],
      `${role} is a member of ${bypassing.join(", ")}, which bypasses row-level security`,
    );
  });
});

test(`the ${role} role can read and write business rows`, async () => {
  await withPgClient(connectionString, async (client) => {
    const rights = await one<{ can_select: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean }>(
      client,
      `select has_table_privilege($1, 'public.orders', 'SELECT') as can_select,
              has_table_privilege($1, 'public.orders', 'INSERT') as can_insert,
              has_table_privilege($1, 'public.orders', 'UPDATE') as can_update,
              has_table_privilege($1, 'public.orders', 'DELETE') as can_delete`,
      [role],
    );
    assert.equal(rights.can_select, true, `${role} needs SELECT on public.orders`);
    assert.equal(rights.can_insert, true, `${role} needs INSERT on public.orders`);
    assert.equal(rights.can_update, true, `${role} needs UPDATE on public.orders`);
    assert.equal(rights.can_delete, true, `${role} needs DELETE on public.orders`);
  });
});

test(`the ${role} role cannot change the schema, truncate, or read the migration log`, async () => {
  await withPgClient(connectionString, async (client) => {
    const rights = await one<{
      create_public: boolean;
      create_staging: boolean;
      truncate_orders: boolean;
      truncate_customers: boolean;
      read_migrations: boolean;
    }>(
      client,
      `select has_schema_privilege($1, 'public', 'CREATE') as create_public,
              has_schema_privilege($1, 'staging', 'CREATE') as create_staging,
              has_table_privilege($1, 'public.orders', 'TRUNCATE') as truncate_orders,
              has_table_privilege($1, 'public.customers', 'TRUNCATE') as truncate_customers,
              has_table_privilege($1, 'public.schema_migrations', 'SELECT') as read_migrations`,
      [role],
    );

    assert.equal(rights.create_public, false, `${role} must not create tables in public`);
    assert.equal(rights.create_staging, false, `${role} must not create tables in staging`);
    assert.equal(
      rights.truncate_orders,
      false,
      `${role} can TRUNCATE public.orders, and row-level security does not apply to TRUNCATE`,
    );
    assert.equal(rights.truncate_customers, false, `${role} can TRUNCATE public.customers`);
    assert.equal(rights.read_migrations, false, `${role} must not read public.schema_migrations`);
  });
});
