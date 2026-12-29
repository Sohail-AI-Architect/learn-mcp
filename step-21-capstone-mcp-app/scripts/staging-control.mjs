// Operator-only entry point. Never import this module into the Worker.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { parseEnv } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stagingAccount, stagingOrigin, worker } from "./staging-target.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const secretFile = "worker-staging.vars.tmp";
const role = "learn_mcp_connector";
const migration = readFileSync(new URL("../migrations/0001_better_auth.sql", import.meta.url), "utf8");
const queues = ["order-imports-dlq", "events-dlq", "order-imports", "events"];
const companies = [
  ["shared", "org-stage-cedar", "cedar-31", "PO-A-21", 3, 0],
  ["dedicated", "org-stage-maple", "maple-82", "PO-B-21", 7, 22],
];

function requireCheck(ok, stage) {
  if (!ok) throw new Error("Staging check failed: " + stage);
}

export function target(env) {
  const id = stagingAccount(env.CLOUDFLARE_ACCOUNT_ID);
  const label = env.MCP_STAGING_SUBDOMAIN_21;
  const origin = stagingOrigin(label);
  requireCheck(env.CLOUDFLARE_API_TOKEN, "Cloudflare credential");
  const databases = companies.map(([tier]) => {
    const host = env["NEON_" + tier.toUpperCase() + "_HOST"];
    const password = env["NEON_" + tier.toUpperCase() + "_PASSWORD"];
    requireCheck(/^ep-[a-z0-9-]+(?:\.c-\d+)?\.ap-southeast-1\.aws\.neon\.tech$/.test(host)
      && !host.includes("-pooler.") && password?.length >= 24, tier + " direct Singapore origin");
    return { host, port: 5432, database: "stockroom-staging-" + tier, user: role, password };
  });
  requireCheck(databases[0].host !== databases[1].host &&
    databases[0].password !== databases[1].password, "distinct Neon hosts and credentials");
  return { id, label, origin, databases };
}

export async function verifyDatabase(connection, index) {
  const { Client } = await import("pg");
  const [tier, org, customer, po, total, stock] = companies[index];
  const client = new Client({ ...connection, ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 12000, query_timeout: 12000 });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const one = async (sql, args) => (await client.query(sql, args)).rows[0];
    const r = await one("SELECT current_database() AS db,current_user AS who, " +
      "rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit OR rolreplication) AS restricted " +
      "FROM pg_roles WHERE rolname=current_user");
    requireCheck(r.db === connection.database && r.who === role && r.restricted, tier + " role");
    const context = id => client.query("SELECT set_config('app.tenant_id',$1,true)", [id]);
    const totals = () => one("SELECT (SELECT count(*)::int FROM orders WHERE customer_id=$1) AS orders, " +
      "(SELECT sum(quantity*unit_cost) FROM inventory_purchase_order_items WHERE po_id=$2) AS total, " +
      "(SELECT sum(on_hand) FROM inventory_stock_levels) AS stock", [customer, po]);
    const hidden = row => row.orders === 0 && row.total === null && row.stock === null;
    requireCheck(hidden(await totals()), tier + " missing tenant");
    await context(org);
    const own = await totals();
    requireCheck(own.orders === 2 && own.total !== null && Number(own.total) === total &&
      own.stock !== null && Number(own.stock) === stock, tier + " positive fixture");
    const routing = () => one("SELECT tier,database_binding FROM tenants");
    const route = await routing();
    requireCheck(route.tier === tier && route.database_binding === (index ? "HYPERDRIVE_DEDICATED" : "HYPERDRIVE"), tier + " route");
    // Same physical database, same record IDs, different tenant context.
    await context(companies[1 - index][1]);
    requireCheck(hidden(await totals()), tier + " foreign visibility");
    if (!index) {
      const b = await routing();
      requireCheck(b.tier === "dedicated" && b.database_binding === "HYPERDRIVE_DEDICATED", "B routing in shared");
    }
    await client.query("ROLLBACK");
  } finally {
    await client.end().catch(() => {});
  }
}

export async function prepare(env, create, send = fetch, verify = verifyDatabase) {
  const { id, label, databases, origin } = target(env);
  async function api(path, body) {
    const res = await send("https://api.cloudflare.com/client/v4/accounts/" + id + path, {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(45000),
      headers: { authorization: "Bearer " + env.CLOUDFLARE_API_TOKEN, "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
    requireCheck(res.ok, path + " HTTP " + res.status);
    const data = await res.json();
    requireCheck(data.success && data.result, path);
    return data.result;
  }
  requireCheck((await api("/workers/subdomain")).subdomain === label, "account and subdomain mismatch");
  for (const [i, db] of databases.entries()) await verify(db, i);
  // This is a separate, small staging account. Refuse ambiguous inventories.
  async function resource(path, field, body) {
    const list = await api(path);
    const found = list.filter(row => row[field] === body[field]);
    requireCheck(found.length === 1 || (create && !found.length), body[field]);
    const entry = found[0] ?? await api(path, body);
    requireCheck(entry[field] === body[field], "resource name");
    return entry;
  }
  const ids = { CLOUDFLARE_ACCOUNT_ID: id, MCP_STAGING_SUBDOMAIN_21: label };
  for (const [i, db] of databases.entries()) {
    const path = "/hyperdrive/configs";
    const hd = await resource(path, "name", { name: worker + "-" + companies[i][0],
      origin: { ...db, scheme: "postgres" }, caching: { disabled: true }, mtls: { sslmode: "require" } });
    requireCheck(/^[a-f0-9]{32}$/.test(hd.id), "Hyperdrive ID");
    const actual = await api(path + "/" + hd.id);
    requireCheck(actual.caching?.disabled === true && actual.origin?.scheme === "postgres" &&
      ["host", "port", "database", "user"].every(k => actual.origin[k] === db[k]), "Hyperdrive origin or cache");
    ids[i ? "STAGING_HYPERDRIVE_DEDICATED" : "STAGING_HYPERDRIVE_SHARED"] = hd.id;
  }
  requireCheck(ids.STAGING_HYPERDRIVE_SHARED !== ids.STAGING_HYPERDRIVE_DEDICATED, "Hyperdrive reuse");
  const d1 = await resource("/d1/database", "name", { name: worker + "-auth", primary_location_hint: "apac" });
  requireCheck(/^[a-f0-9-]{36}$/.test(d1.uuid), "D1 ID");
  ids.STAGING_D1_ID = d1.uuid;
  const query = async sql => {
    const results = await api("/d1/database/" + d1.uuid + "/query", { sql });
    requireCheck(results.length && results.every(x => x.success), "D1 query");
    return results[0].results;
  };
  const schema = () => query("SELECT name FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'");
  let objects = await schema();
  if (!objects.length && create) {
    await query(migration);
    objects = await schema();
  }
  const expected = [...migration.matchAll(/create (?:unique )?(?:table|index) "([^"]+)"/gi)].map(m => m[1]);
  requireCheck(expected.length >= 15 && expected.every(name => objects.some(o => o.name === name)), "D1 auth schema");
  ids.STAGING_KV_ID = (await resource("/storage/kv/namespaces", "title", { title: worker + "-settings" })).id;
  requireCheck(/^[a-f0-9]{32}$/.test(ids.STAGING_KV_ID), "KV ID");
  for (const q of queues) await resource("/queues", "queue_name", { queue_name: worker + "-" + q });
  return { origin, ids };
}

function run(args, env) {
  const result = spawnSync(process.execPath, args, { env, stdio: "inherit", cwd: root });
  requireCheck(result.status === 0, "child process");
}

async function main() {
  process.chdir(root);
  const action = process.argv[2];
  requireCheck(["provision", "check", "deploy", "smoke"].includes(action), "command");
  const env = parseEnv(readFileSync("staging.vars.tmp", "utf8"));
  const origin = stagingOrigin(env.MCP_STAGING_SUBDOMAIN_21);
  if (action === "smoke") {
    const ready = await fetch(origin + "/_staging/ready", { redirect: "error", signal: AbortSignal.timeout(12000) });
    requireCheck(ready.status === 204, "readiness");
    return run(["scripts/smoke-test.ts", origin], process.env);
  }
  const { ids } = await prepare(env, action === "provision");
  console.log("Verified account, restricted Neon reads, routing, Hyperdrive, D1, KV and queues.", origin);
  if (action === "provision" && !existsSync(secretFile)) {
    const fresh = () => randomBytes(32).toString("hex");
    writeFileSync(secretFile, "BETTER_AUTH_SECRET=" + fresh() + "\nCONFIRMATION_SECRET=" + fresh() + "\n",
      { flag: "wx", mode: 0o600 });
    console.log("Created private Worker secrets. Preserve this file for redeployment.");
  }
  if (action !== "deploy") return;
  const secrets = parseEnv(readFileSync(secretFile, "utf8"));
  requireCheck(Object.keys(secrets).length === 2 && secrets.BETTER_AUTH_SECRET?.length >= 32 &&
    secrets.CONFIRMATION_SECRET?.length >= 32 && secrets.BETTER_AUTH_SECRET !== secrets.CONFIRMATION_SECRET, "Worker secrets");
  requireCheck(process.env.npm_execpath, "invoke using npm run deploy:staging");
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CF_|CLOUDFLARE_|STAGING_|NEON_|STRIPE_)/i.test(k)));
  run([process.env.npm_execpath, "run", "build:widgets"], clean);
  run([process.env.npm_execpath, "exec", "--offline", "--", "cf", "deploy", "--mode", "staging",
    "--secrets-file", secretFile], { ...clean, ...ids, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    // Never emit provider bodies, URLs with credentials, SQL data or request headers.
    const message = String(error.message);
    console.error(message.startsWith("Staging check failed: ") ? message :
      "Staging stopped. Check private input files, account, HTTPS connectivity and direct Neon logins.");
    process.exitCode = 1;
  });
}
