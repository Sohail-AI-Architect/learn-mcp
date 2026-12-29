import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { prepare, target } from "./staging-control.mjs";

const input = {
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "fake",
  MCP_STAGING_SUBDOMAIN_21: "isolated-pilot",
  NEON_SHARED_HOST: "ep-first.c-2.ap-southeast-1.aws.neon.tech",
  NEON_DEDICATED_HOST: "ep-next.ap-southeast-1.aws.neon.tech",
  NEON_SHARED_PASSWORD: "x".repeat(24), NEON_DEDICATED_PASSWORD: "y".repeat(24),
};
const auth = readFileSync(new URL("../migrations/0001_better_auth.sql", import.meta.url), "utf8");

function cloud(fault) {
  const base = "https://api.cloudflare.com/client/v4/accounts/" + input.CLOUDFLARE_ACCOUNT_ID;
  const resources = new Map();
  let schema = [], writes = 0;
  const send = async (url, req) => {
    assert.ok(url.startsWith(base + "/"));
    assert.equal(req.redirect, "error");
    const route = url.slice(base.length);
    const body = req.body && JSON.parse(req.body);
    const reply = result => Response.json({ success: true, result });
    if (route === "/workers/subdomain") return reply({ subdomain: fault === "label" ? "wrong" : input.MCP_STAGING_SUBDOMAIN_21 });
    if (route.endsWith("/query")) {
      if (body.sql === auth) {
        writes++;
        schema = [...auth.matchAll(/create (?:unique )?(?:table|index) "([^"]+)"/gi)].map(m => ({ name: m[1] }));
        return reply([{ success: true }]);
      }
      assert.match(body.sql, /^SELECT name FROM sqlite_master/);
      return reply([{ success: true, results: schema }]);
    }
    if (route.startsWith("/hyperdrive/configs/")) {
      const cfg = structuredClone(resources.get("/hyperdrive/configs").find(r => route.endsWith(r.id)));
      if (fault === "cache") cfg.caching.disabled = false;
      if (fault === "owner") cfg.origin.user = "neondb_owner";
      if (fault === "origin") cfg.origin.database = "neondb";
      return reply(cfg);
    }
    const list = resources.get(route) ?? [];
    if (!body) return reply(list);
    assert.equal(req.method, "POST");
    writes++;
    const row = { ...body, id: String(writes).padStart(32,"0"), uuid: "11111111-1111-4111-8111-111111111111" };
    if (body.origin) {
      assert.equal(body.origin.user, "learn_mcp_connector");
      assert.equal(body.mtls.sslmode, "require");
      assert.equal(body.caching.disabled, true);
      delete row.origin.password;
    }
    resources.set(route, [...list, row]);
    return reply(row);
  };
  return { send, resources, count: () => writes };
}

test("reject unsafe labels, reused passwords, pooled endpoints and duplicate origins", () => {
  for (const change of [{ MCP_STAGING_SUBDOMAIN_21: "raziasohail1987" }, { CLOUDFLARE_ACCOUNT_ID: "" },
    { NEON_SHARED_HOST: input.NEON_DEDICATED_HOST }, { NEON_SHARED_PASSWORD: input.NEON_DEDICATED_PASSWORD },
    { NEON_SHARED_HOST: "ep-first-pooler.ap-southeast-1.aws.neon.tech" }, { NEON_SHARED_HOST: "outside.invalid" }]) {
    assert.throws(() => target({ ...input, ...change }));
  }
});

test("provision once, then verify without writes", async () => {
  const cf = cloud();
  const verified = [];
  const connect = async db => verified.push(db.database);
  const first = await prepare(input, true, cf.send, connect);
  assert.deepEqual(verified, ["stockroom-staging-shared","stockroom-staging-dedicated"]);
  assert.equal(first.origin, "https://learn-mcp-step-21-staging.isolated-pilot.workers.dev");
  assert.equal(cf.count(), 9);
  assert.equal(cf.resources.get("/queues").length, 4);
  assert.deepEqual(await prepare(input, false, cf.send, connect), first);
  assert.deepEqual(await prepare(input, true, cf.send, connect), first);
  assert.equal(cf.count(), 9);
});
test("no provisioning when account identity or Neon verification fails", async () => {
  for (const fault of ["label","neon"]) {
    const cf = cloud(fault);
    await assert.rejects(prepare(input, true, cf.send, async () => { throw new Error("blocked"); }));
    assert.equal(cf.count(), 0);
  }
});
for (const fault of ["origin","owner","cache"]) {
  test("refuse wrong Hyperdrive " + fault, async () => {
    const cf = cloud(fault);
    await assert.rejects(prepare(input, true, cf.send, async () => {}), /Hyperdrive origin/);
    assert.equal(cf.count(), 1);
  });
}
