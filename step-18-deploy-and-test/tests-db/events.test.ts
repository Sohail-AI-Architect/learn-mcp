import test from "node:test";
import assert from "node:assert/strict";
import { withPgClient, forTenant } from "../src/db.ts";
import { deliverOutboxEvent, listRecentEventsForTenant, type EventEnvelope } from "../src/events.ts";

function mustEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required for DB tests`);
  return v;
}
const adminUrl = mustEnv("TEST_DATABASE_URL");
const dedicatedAdminUrl = mustEnv("TEST_DATABASE_URL_DEDICATED");

function makeD1(members: Array<{ orgId: string; userId: string; role: string }>) {
  return {
    prepare(sql: string) {
      const s = sql.toLowerCase();
      return {
        bind(...args: any[]) {
          return {
            async first<T>() {
              if (s.includes("from member") && s.includes("organizationid") && s.includes("userid")) {
                const [orgId, userId] = args;
                const m = members.find((x) => x.orgId === orgId && x.userId === userId);
                return (m ? { role: m.role } : null) as T;
              }
              return null as T;
            },
            async all<T>() { return { results: [] as T[] }; },
            async run() { return { success: true }; },
          };
        },
      };
    },
  } as unknown as D1Database;
}

async function seedTenant(orgId: string) {
  await withPgClient(adminUrl, async (client) => {
    await client.query(`insert into tenants (org_id, tier, database_binding) values ($1,'shared','HYPERDRIVE') on conflict (org_id) do nothing`, [orgId]);
  });
}

async function clean(orgId: string, eventId: string) {
  await withPgClient(adminUrl, async (client) => forTenant(client, { orgId }, async (tx) => {
    await tx.query(`delete from event_deliveries where org_id=$1 and event_id=$2`, [orgId, eventId]);
    await tx.query(`delete from event_subscriptions where org_id=$1`, [orgId]);
    await tx.query(`delete from event_outbox where org_id=$1 and event_id=$2`, [orgId, eventId]);
  }));
}

test("events are tenant-scoped and duplicate delivery is ignored", async () => {
  const orgA = "org_evt_a";
  const orgB = "org_evt_b";
  const userA = "user_evt_a";
  const userB = "user_evt_b";
  const eventId = "evt_test_dup_1";
  await seedTenant(orgA);
  await seedTenant(orgB);
  await clean(orgA, eventId);
  await clean(orgB, eventId);

  // org A outbox event + subscription
  await withPgClient(adminUrl, async (client) => forTenant(client, { orgId: orgA }, async (tx) => {
    await tx.query(
      `insert into event_outbox (org_id, event_id, event_type, payload) values ($1,$2,$3,$4::jsonb)`,
      [orgA, eventId, "order.created", JSON.stringify({ order_id: "SO-1", total: 10, customer_name: "Acme" })],
    );
    await tx.query(`insert into event_subscriptions (org_id, user_id, event_type) values ($1,$2,$3) on conflict do nothing`, [orgA, userA, "order.created"]);
  }));
  // org B has a subscription but must never receive org A's event
  await withPgClient(adminUrl, async (client) => forTenant(client, { orgId: orgB }, async (tx) => {
    await tx.query(`insert into event_subscriptions (org_id, user_id, event_type) values ($1,$2,$3) on conflict do nothing`, [orgB, userB, "order.created"]);
  }));

  const env = { DB: makeD1([{ orgId: orgA, userId: userA, role: "member" }, { orgId: orgB, userId: userB, role: "member" }]), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };
  const msg: EventEnvelope = { orgId: orgA, userId: userA, requestId: "req_evt_1", eventId, eventType: "order.created" };

  const r1 = await deliverOutboxEvent(env as any, msg);
  assert.equal(r1.notFound, false);
  assert.equal(r1.delivered, 1);

  // duplicate delivery ignored
  const r2 = await deliverOutboxEvent(env as any, msg);
  assert.equal(r2.delivered, 0);
  assert.equal(r2.skipped >= 1, true);

  // org B cannot see org A's event
  const orgBEvents = await listRecentEventsForTenant(env as any, orgB, 50);
  assert.equal(orgBEvents.some((e: any) => e.event_id === eventId), false);

  // org A can see its own event
  const orgAEvents = await listRecentEventsForTenant(env as any, orgA, 50);
  assert.equal(orgAEvents.some((e: any) => e.event_id === eventId), true);

  // delivery row exists only for orgA/userA
  const deliveries = await withPgClient(adminUrl, async (client) => forTenant(client, { orgId: orgA }, async (tx) => {
    const r = await tx.query(`select subscriber_user_id from event_deliveries where org_id=$1 and event_id=$2`, [orgA, eventId]);
    return r.rows as Array<{ subscriber_user_id: string }>;
  }));
  assert.deepEqual(deliveries.map(d=>d.subscriber_user_id), [userA]);
});
