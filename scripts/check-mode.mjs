import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";

// Run only on the CI runner. Config evaluation neither builds nor deploys.
const file = pathToFileURL(resolve("cloudflare.config.ts"));
const { default: config } = await import(file);
const get = mode => config({ isPreview: false, mode });
const prod = await get("production");
const dev = await get("dev");
assert.notEqual(prod.worker.name, dev.worker.name);
assert.throws(() => get("typo"), /Invalid Worker mode/);
delete process.env.STAGING_D1_ID;
assert.throws(() => get("staging"), /staging binding/);
process.env.STAGING_D1_ID = randomUUID();
for (const key of ["STAGING_KV_ID", "STAGING_HYPERDRIVE_SHARED", "STAGING_HYPERDRIVE_DEDICATED"]) {
  process.env[key] = randomUUID().replaceAll("-", "");
}
if (prod.worker.name === "learn-mcp-step-21") {
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  assert.throws(() => get("staging"), /separate Cloudflare/);
  process.env.CLOUDFLARE_ACCOUNT_ID = randomUUID().replaceAll("-", "");
  process.env.MCP_STAGING_SUBDOMAIN_21 = "raziasohail1987";
  assert.throws(() => get("staging"), /staging workers/);
  process.env.MCP_STAGING_SUBDOMAIN_21 = "isolated-pilot";
}
const stage = await get("staging");
assert.equal(stage.worker.name, prod.worker.name + "-staging");
if (prod.worker.name === "learn-mcp-step-21") {
  assert.equal(stage.accountId, process.env.CLOUDFLARE_ACCOUNT_ID);
  assert.ok(JSON.stringify(stage.worker.env.BETTER_AUTH_URL).includes("learn-mcp-step-21-staging.isolated-pilot.workers.dev"));
  assert.equal(stage.worker.triggers.length, 4);
  assert.ok(stage.worker.env.BILLING_USAGE && stage.worker.env.AI);
  assert.ok(!stage.worker.env.STRIPE_SECRET_KEY && prod.worker.env.STRIPE_SECRET_KEY);
}
for (const binding of ["DB", "SETTINGS_CACHE", "HYPERDRIVE", "HYPERDRIVE_DEDICATED",
  "ORDER_IMPORTS", "EVENTS_QUEUE", "SALES_REPORT", "USER_STATE", "BETTER_AUTH_URL"]) {
  assert.ok(stage.worker.env[binding], binding);
  assert.notDeepEqual(stage.worker.env[binding], prod.worker.env[binding], binding);
}
process.env.STAGING_HYPERDRIVE_SHARED = process.env.STAGING_HYPERDRIVE_DEDICATED;
assert.throws(() => get("staging"), /staging binding/);
