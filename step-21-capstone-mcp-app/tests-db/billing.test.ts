import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { applyStripeEvent, getCompanyPlan, planForName, recordCheckoutSession } from "../src/billing.ts";
import { withPgClient, forTenant } from "../src/db.ts";

const connectionString = process.env.TEST_DATABASE_URL ?? "";
const run = `${Date.now()}${Math.floor(Math.random() * 10000)}`;

function orgId(label: string): string { return `org-bill-${run}-${label}`; }

async function cleanup(client: Client, org: string): Promise<void> {
  await client.query("delete from billing_events where org_id = $1", [org]);
  await client.query("delete from billing_checkout_sessions where org_id = $1", [org]);
  await client.query("delete from company_plans where org_id = $1", [org]);
}

test("checkout session recorded for company A cannot change company B's plan, even if metadata names B", async () => {
  const orgA = orgId("a");
  const orgB = orgId("b");
  await withPgClient(connectionString, async (client) => {
    try {
      // seed plans
      await forTenant(client, { orgId: orgA }, async (tx) => { await getCompanyPlan(tx, orgA); });
      await forTenant(client, { orgId: orgB }, async (tx) => { await getCompanyPlan(tx, orgB); });
      // session belongs to A
      await forTenant(client, { orgId: orgA }, async (tx) => { await recordCheckoutSession(tx, orgA, `cs_${run}_a`, "pro"); });

      const result = await applyStripeEvent(connectionString, {
        id: `evt_${run}_cross`,
        type: "checkout.session.completed",
        created: 1000,
        data: { object: { id: `cs_${run}_a`, metadata: { org_id: orgB, plan: "team" } } },
      } as any);

      assert.equal(result.applied, true);
      assert.equal(result.orgId, orgA);

      const planA = await forTenant(client, { orgId: orgA }, async (tx) => getCompanyPlan(tx, orgA));
      const planB = await forTenant(client, { orgId: orgB }, async (tx) => getCompanyPlan(tx, orgB));
      assert.equal(planA.plan, "pro");
      assert.equal(planB.plan, "free");
    } finally {
      await cleanup(client, orgA);
      await cleanup(client, orgB);
    }
  });
});

test("same Stripe event delivered twice changes the plan once (idempotent)", async () => {
  const org = orgId("dup");
  await withPgClient(connectionString, async (client) => {
    try {
      await forTenant(client, { orgId: org }, async (tx) => { await getCompanyPlan(tx, org); await recordCheckoutSession(tx, org, `cs_${run}_dup`, "team"); });
      const event = { id: `evt_${run}_dup`, type: "checkout.session.completed", created: 2000, data: { object: { id: `cs_${run}_dup` } } } as any;
      const first = await applyStripeEvent(connectionString, event);
      const second = await applyStripeEvent(connectionString, event);
      assert.equal(first.applied, true);
      assert.equal(second.applied, false);
      assert.match(second.reason, /duplicate/);
      const plan = await forTenant(client, { orgId: org }, async (tx) => getCompanyPlan(tx, org));
      assert.equal(plan.plan, "team");
      const count = await forTenant(client, { orgId: org }, async (tx) => (await tx.query("select count(*)::int as n from billing_events where event_id=$1", [event.id])).rows[0]);
      assert.equal((count as any).n, 1);
    } finally { await cleanup(client, org); }
  });
});

test("older event arriving after a newer one does not undo the plan", async () => {
  const org = orgId("stale");
  await withPgClient(connectionString, async (client) => {
    try {
      await forTenant(client, { orgId: org }, async (tx) => { await getCompanyPlan(tx, org); await recordCheckoutSession(tx, org, `cs_${run}_new`, "team"); await recordCheckoutSession(tx, org, `cs_${run}_old`, "pro"); });
      const newer = await applyStripeEvent(connectionString, { id: `evt_${run}_newer`, type: "checkout.session.completed", created: 3000, data: { object: { id: `cs_${run}_new` } } } as any);
      const older = await applyStripeEvent(connectionString, { id: `evt_${run}_older`, type: "checkout.session.completed", created: 1000, data: { object: { id: `cs_${run}_old` } } } as any);
      assert.equal(newer.applied, true);
      assert.equal(older.applied, false);
      assert.match(older.reason, /stale/);
      const plan = await forTenant(client, { orgId: org }, async (tx) => getCompanyPlan(tx, org));
      assert.equal(plan.plan, "team");
    } finally { await cleanup(client, org); }
  });
});
