import { forTenant, withPgClient } from "./db.ts";
import { resolveTenant } from "./tenant.ts";
import type { TenantEnvelope } from "./tenant.ts";

export type EventType = "order.created" | "sales.threshold_reached";
export type EventEnvelope = TenantEnvelope & { eventId: string; eventType: EventType };

export type EventOutboxRow = {
  event_id: string;
  event_type: string;
  payload: unknown;
  created_at: string;
  published_at: string | null;
};

export function newEventId(prefix = "evt"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function listRecentEventsForTenant(env: any, orgId: string, limit: number): Promise<EventOutboxRow[]> {
  const connectionString = await getConnectionStringForOrg(env, orgId);
  return withPgClient(connectionString, async (client) =>
    forTenant(client, { orgId }, async (tx) => {
      const r = await tx.query(
        `select event_id, event_type, payload, created_at::text, published_at::text
         from event_outbox where org_id=$1 order by created_at desc limit $2`,
        [orgId, limit],
      );
      return r.rows as EventOutboxRow[];
    }),
  );
}

export async function getConnectionStringForOrg(env: any, orgId: string): Promise<string> {
  const shared = env.HYPERDRIVE.connectionString;
  if (!shared) throw new Error("HYPERDRIVE is not configured.");
  return withPgClient(shared, async (client) => {
    const r = await client.query("select database_binding from tenants where org_id = $1 limit 1", [orgId]);
    const row = r.rows[0] as { database_binding?: string } | undefined;
    if (!row) throw new Error(`Unknown tenant for org ${orgId}.`);
    const binding = row.database_binding === "HYPERDRIVE_DEDICATED" ? env.HYPERDRIVE_DEDICATED : env.HYPERDRIVE;
    const cs = (binding as { connectionString?: string } | undefined)?.connectionString;
    if (!cs) throw new Error(`Database binding ${row.database_binding} is not configured.`);
    return cs;
  });
}

export async function enqueueOutboxEvent(env: any, msg: EventEnvelope): Promise<void> {
  if (!env.EVENTS_QUEUE) return;
  await env.EVENTS_QUEUE.send(msg);
}

export async function deliverOutboxEvent(env: any, msg: EventEnvelope): Promise<{ delivered: number; skipped: number; notFound: boolean }> {
  const connectionString = await getConnectionStringForOrg(env, msg.orgId);
  return withPgClient(connectionString, async (client) =>
    forTenant(client, { orgId: msg.orgId }, async (tx) => {
      const ev = await tx.query(
        `select event_id, event_type, payload from event_outbox where org_id=$1 and event_id=$2`,
        [msg.orgId, msg.eventId],
      );
      if (ev.rowCount !== 1) return { delivered: 0, skipped: 0, notFound: true };

      const subs = await tx.query(
        `select user_id from event_subscriptions where org_id=$1 and event_type=$2`,
        [msg.orgId, msg.eventType],
      );
      let delivered = 0;
      let skipped = 0;
      for (const row of subs.rows as Array<{ user_id: string }>) {
        // delivery-time membership check (D1 source of truth)
        const tenant = await resolveTenant(env.DB, env.HYPERDRIVE.connectionString, { sub: row.user_id, org_id: msg.orgId }).catch(() => null);
        const active = !!tenant && ["owner", "admin", "member"].includes(tenant.role) && tenant.orgId === msg.orgId;
        if (!active) {
          await tx.query(`delete from event_subscriptions where org_id=$1 and user_id=$2`, [msg.orgId, row.user_id]);
          skipped++;
          continue;
        }
        const ins = await tx.query(
          `insert into event_deliveries (org_id, event_id, subscriber_user_id, status)
           values ($1,$2,$3,'delivered')
           on conflict (org_id, event_id, subscriber_user_id) do nothing`,
          [msg.orgId, msg.eventId, row.user_id],
        );
        if ((ins.rowCount ?? 0) === 0) { skipped++; continue; } // duplicate delivery ignored
        delivered++;
      }

      await tx.query(`update event_outbox set published_at = coalesce(published_at, now()) where org_id=$1 and event_id=$2`, [msg.orgId, msg.eventId]);
      return { delivered, skipped, notFound: false };
    }),
  );
}
