import { seedTenant } from "../src/seed.ts";
import { withPgClient } from "../src/db.ts";

/**
 * Seeds one company's normalized sales data from the demo company.
 *
 *   npm run db:seed -- --org <orgId>
 *   npm run db:seed -- --org <orgId> --env TEST_DATABASE_URL
 *
 * The org id is the company id from the sign-in database (step 4), not an email
 * and not a name. Nothing secret is printed.
 */

type Options = { orgId: string; envName: string };

function parseArgs(argv: string[]): Options {
  let orgId = "";
  let envName = "DATABASE_URL";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--org") {
      const value = argv[++i];
      if (!value) throw new Error("--org needs a company id, for example --org org-demo-stockroom");
      orgId = value;
    } else if (arg === "--env") {
      const value = argv[++i];
      if (!value) throw new Error("--env needs a variable name, for example --env TEST_DATABASE_URL");
      envName = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!orgId) throw new Error("Missing --org <orgId>. This script only writes to the company you name.");
  return { orgId, envName };
}

async function main(): Promise<void> {
  const { orgId, envName } = parseArgs(process.argv.slice(2));
  const connectionString = process.env[envName];
  if (!connectionString) {
    throw new Error(
      `${envName} is not set. Put it in .dev.vars and run with --env-file=.dev.vars.`,
    );
  }

  const result = await withPgClient(connectionString, (client) => seedTenant(client, orgId));

  console.log(`Seeded ${result.orgId}:`);
  console.log(`  categories:  ${result.categories}`);
  console.log(`  customers:   ${result.customers}`);
  console.log(`  products:    ${result.products}`);
  console.log(`  orders:      ${result.orders}`);
  console.log(`  order items: ${result.orderItems}`);
}

main().catch((error: unknown) => {
  console.error(`Seed failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
