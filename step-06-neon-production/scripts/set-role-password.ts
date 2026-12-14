import type { Client } from "pg";
import { withPgClient } from "../src/db.ts";

/**
 * Gives the connector role its password, once per database.
 *
 *   node --env-file=.dev.vars scripts/set-role-password.ts
 *   node --env-file=.dev.vars scripts/set-role-password.ts --env TEST_DATABASE_URL
 *   node --env-file=.dev.vars scripts/set-role-password.ts --env PROD_DATABASE_URL_ADMIN
 *
 * Why a script and not a migration: a migration file is committed, so a
 * password written into one would sit in git history forever. Here the password
 * comes from CONNECTOR_DB_PASSWORD in `.dev.vars` (git-ignored), and it is
 * quoted with pg's own literal escaping before it reaches ALTER ROLE, so it is
 * never concatenated raw and never printed.
 *
 * The role itself (NOBYPASSRLS, no DDL, no TRUNCATE) is created by
 * db/migrations/0006_connector_role.sql. This script only sets the password and
 * then reads the attributes back, so a role that somehow gained BYPASSRLS fails
 * loudly instead of silently skipping every policy.
 */

type Options = { envName: string };

function parseArgs(argv: string[]): Options {
  let envName = "DATABASE_URL_ADMIN";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--env") {
      const value = argv[++i];
      if (!value) throw new Error("--env needs a variable name, for example --env TEST_DATABASE_URL");
      envName = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { envName };
}

async function setPassword(client: Client, password: string): Promise<void> {
  // ALTER ROLE cannot take a bind parameter, so the value is escaped by pg
  // itself (quotes, backslashes) rather than by string concatenation here.
  const literal = client.escapeLiteral(password);
  await client.query(`alter role learn_mcp_connector with login password ${literal}`);
}

async function main(): Promise<void> {
  const { envName } = parseArgs(process.argv.slice(2));
  const connectionString = process.env[envName];
  const password = process.env.CONNECTOR_DB_PASSWORD;
  if (!connectionString) {
    throw new Error(
      `${envName} is not set. Put it in .dev.vars and run with --env-file=.dev.vars.`,
    );
  }
  if (!password || password.length < 16) {
    throw new Error(
      "CONNECTOR_DB_PASSWORD is not set (or is shorter than 16 characters). " +
        "Generate one into .dev.vars first; it is never printed.",
    );
  }

  const role = await withPgClient(connectionString, async (client) => {
    await setPassword(client, password);
    const result = await client.query<{
      rolname: string;
      rolbypassrls: boolean;
      rolsuper: boolean;
      rolcreaterole: boolean;
      rolcreatedb: boolean;
    }>(
      `select rolname, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb
         from pg_roles
        where rolname = 'learn_mcp_connector'`,
    );
    return result.rows[0];
  });

  if (!role) throw new Error("learn_mcp_connector does not exist: run the migrations first.");
  console.log(`Role ${role.rolname} updated.`);
  console.log(`  bypassrls   = ${role.rolbypassrls}`);
  console.log(`  superuser   = ${role.rolsuper}`);
  console.log(`  createrole  = ${role.rolcreaterole}`);
  console.log(`  createdb    = ${role.rolcreatedb}`);
  if (role.rolbypassrls || role.rolsuper) {
    throw new Error("The connector role can bypass row-level security. Refusing to continue.");
  }
}

main().catch((error: unknown) => {
  console.error(`Setting the role password failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
