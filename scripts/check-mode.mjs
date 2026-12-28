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
const stage = await get("staging");
assert.equal(stage.worker.name, prod.worker.name + "-staging");
for (const binding of ["DB", "SETTINGS_CACHE", "HYPERDRIVE", "HYPERDRIVE_DEDICATED",
  "ORDER_IMPORTS", "EVENTS_QUEUE", "SALES_REPORT", "USER_STATE", "BETTER_AUTH_URL"]) {
  assert.ok(stage.worker.env[binding], binding);
  assert.notDeepEqual(stage.worker.env[binding], prod.worker.env[binding], binding);
}
process.env.STAGING_HYPERDRIVE_SHARED = process.env.STAGING_HYPERDRIVE_DEDICATED;
assert.throws(() => get("staging"), /staging binding/);
