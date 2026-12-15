import { Client } from "pg";

/**
 * Seeds two realistic orgs (org-a, org-b) for RLS/multi-tenant verification.
 *
 *   node --env-file=.dev.vars scripts/seed-multitenant.ts --env TEST_DATABASE_URL
 *   node --env-file=.dev.vars scripts/seed-multitenant.ts --env DATABASE_URL_ADMIN
 */
function parseArgs(argv: string[]) {
  let envName = "TEST_DATABASE_URL";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--env") {
      envName = argv[++i] ?? envName;
    }
  }
  return { envName };
}

const { envName } = parseArgs(process.argv.slice(2));
const url = process.env[envName];
if (!url) throw new Error(`${envName} is not set`);

const client = new Client({ connectionString: url });
await client.connect();

const orgs = [
  { org: "org-a", name: "Aisha", city: "Lahore", product: "Alpha Widget" },
  { org: "org-b", name: "Bilal", city: "Karachi", product: "Beta Widget" },
];

for (const o of orgs) {
  await client.query("begin");
  await client.query("select set_config('app.tenant_id', $1, true)", [o.org]);
  const exists = await client.query("select 1 from orders where org_id=$1 limit 1", [o.org]);
  if ((exists.rowCount ?? 0) === 0) {
    await client.query("insert into categories (org_id,category_id,name) values ($1,$2,$3) on conflict do nothing", [o.org, "cat-starter", "Starter"]);
    await client.query("insert into customers (org_id,customer_id,name,email,city) values ($1,$2,$3,$4,$5) on conflict do nothing", [o.org, "cust-1", o.name, `buyer@${o.org}.test`, o.city]);
    await client.query("insert into products (org_id,product_id,name,category_id,list_price) values ($1,$2,$3,$4,$5) on conflict do nothing", [o.org, "prod-1", o.product, "cat-starter", 100]);
    await client.query("insert into orders (org_id,order_id,customer_id,ordered_at,status) values ($1,$2,$3,$4,'paid') on conflict do nothing", [o.org, "ord-001", "cust-1", "2026-12-01T10:00:00Z"]);
    await client.query("insert into order_items (org_id,order_id,line_no,product_id,quantity,unit_price) values ($1,$2,1,$3,2,100) on conflict do nothing", [o.org, "ord-001", "prod-1"]);
    await client.query("insert into staging.flat_sales (org_id,order_id,order_date,customer_name,customer_email,customer_city,product_name,product_category,unit_price,quantity) values ($1,'ord-001','2026-12-01',$2,$3,$4,$5,'Starter',100,'2')", [o.org, o.name, `buyer@${o.org}.test`, o.city, o.product]);
    console.log(`seeded ${o.org}`);
  } else {
    console.log(`exists ${o.org}`);
  }
  await client.query("commit");
}

await client.end();
