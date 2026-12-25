import type { Client } from "pg";
import { forTenant, withPgClient } from "./db.ts";
import { tenantKey, type TenantContext, type TenantEnvelope } from "./tenant.ts";

export type PlanName = "free" | "pro" | "team";

export const PLANS: Record<PlanName, { name: PlanName; label: string; monthlyToolCalls: number; priceUsd: number }> = {
  free: { name: "free", label: "Free", monthlyToolCalls: 50, priceUsd: 0 },
  pro: { name: "pro", label: "Pro", monthlyToolCalls: 500, priceUsd: 49 },
  team: { name: "team", label: "Team", monthlyToolCalls: 2000, priceUsd: 199 },
};

export function planForName(name: string | null | undefined): (typeof PLANS)[PlanName] {
  if (name === "pro" || name === "team" || name === "free") return PLANS[name];
  return PLANS.free;
}

export function monthKey(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type CompanyPlan = {
  orgId: string;
  plan: PlanName;
  status: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodEnd: string | null;
  lastEventCreated: number;
};

export async function getCompanyPlan(tx: Client, orgId: string): Promise<CompanyPlan> {
  const res = await tx.query(
    `insert into company_plans (org_id, plan) values ($1, 'free')
     on conflict (org_id) do update set org_id = excluded.org_id
     returning org_id, plan, status, stripe_customer_id, stripe_subscription_id, current_period_end, last_event_created`,
    [orgId],
  );
  const row = res.rows[0] as any;
  return {
    orgId: row.org_id,
    plan: planForName(row.plan).name,
    status: String(row.status ?? "active"),
    stripeCustomerId: row.stripe_customer_id ?? null,
    stripeSubscriptionId: row.stripe_subscription_id ?? null,
    currentPeriodEnd: row.current_period_end ? new Date(row.current_period_end).toISOString() : null,
    lastEventCreated: Number(row.last_event_created ?? 0),
  };
}

export async function recordCheckoutSession(tx: Client, orgId: string, sessionId: string, plan: PlanName): Promise<void> {
  await tx.query(
    `insert into billing_checkout_sessions (session_id, org_id, plan, status) values ($1,$2,$3,'pending')
     on conflict (session_id) do nothing`,
    [sessionId, orgId, plan],
  );
}

export type StripeEventLike = {
  id: string;
  type: string;
  created?: number;
  data?: { object?: any };
};

export type WebhookResult = { ok: boolean; applied: boolean; reason: string; orgId?: string; plan?: PlanName };

export async function applyStripeEvent(sharedDatabaseUrl: string, event: StripeEventLike): Promise<WebhookResult> {
  const sessionId = String(event.data?.object?.id ?? event.data?.object?.checkout_session ?? event.data?.object?.metadata?.session_id ?? "");
  const obj = event.data?.object ?? {};
  // For checkout.session.completed, session id is object.id. For subscription events, we may get metadata.session_id; else fallback.
  const checkoutSessionId =
    event.type === "checkout.session.completed" ? String(obj.id ?? "") :
    String(obj.metadata?.checkout_session_id ?? obj.metadata?.session_id ?? "");
  if (!checkoutSessionId && event.type !== "customer.subscription.deleted" && event.type !== "customer.subscription.updated") {
    return { ok: true, applied: false, reason: "ignored: no checkout session reference" };
  }

  return withPgClient(sharedDatabaseUrl, async (client) => {
    // Narrow lookup (no tenant context). Function is SECURITY DEFINER and returns only org_id.
    let orgId: string | null = null;
    if (checkoutSessionId) {
      const found = await client.query(`select billing_org_for_session($1) as org_id`, [checkoutSessionId]);
      orgId = (found.rows[0] as any)?.org_id ?? null;
    }
    // Subscription events may carry our org_id in metadata we set when creating checkout? No - README says never trust metadata.
    // For subscription deletion without session mapping, try subscription id lookup inside tenantless? cannot due to RLS.
    if (!orgId && typeof obj.subscription === "string") {
      // no safe mapping without metadata; ignore
    }
    if (!orgId && typeof obj.id === "string" && event.type.startsWith("customer.subscription.")) {
      // attempt lookup by subscription id via definer function? not present; ignore safely.
      return { ok: true, applied: false, reason: "ignored: no trusted company mapping for subscription event" };
    }
    if (!orgId) return { ok: true, applied: false, reason: "ignored: unknown session" };

    return forTenant(client, { orgId }, async (tx) => {
      // Idempotency: event_id unique.
      const seen = await tx.query(`select 1 from billing_events where event_id = $1`, [event.id]);
      if ((seen.rowCount ?? 0) > 0) return { ok: true, applied: false, reason: "duplicate event", orgId };

      const current = await getCompanyPlan(tx, orgId);
      const eventCreated = Number(event.created ?? 0);

      // Do not apply older events over newer state.
      if (eventCreated > 0 && current.lastEventCreated > 0 && eventCreated < current.lastEventCreated) {
        await tx.query(
          `insert into billing_events (event_id, org_id, event_type, stripe_created) values ($1,$2,$3,$4) on conflict do nothing`,
          [event.id, orgId, event.type, eventCreated],
        );
        return { ok: true, applied: false, reason: "stale event ignored", orgId, plan: current.plan };
      }

      let nextPlan: PlanName = current.plan;
      let nextStatus = current.status;
      let subscriptionId = current.stripeSubscriptionId;
      let customerId = current.stripeCustomerId;
      let periodEnd = current.currentPeriodEnd;

      if (event.type === "checkout.session.completed") {
        const session = obj;
        const sessionPlan = await tx.query(`select plan from billing_checkout_sessions where session_id = $1 and org_id = $2`, [checkoutSessionId, orgId]);
        const plan = planForName((sessionPlan.rows[0] as any)?.plan ?? "free").name;
        nextPlan = plan;
        nextStatus = "active";
        subscriptionId = typeof session.subscription === "string" ? session.subscription : subscriptionId;
        customerId = typeof session.customer === "string" ? session.customer : customerId;
        await tx.query(`update billing_checkout_sessions set status='completed', stripe_event_created=$2 where session_id=$1`, [checkoutSessionId, eventCreated]);
      } else if (event.type === "customer.subscription.updated") {
        const sub = obj;
        const status = String(sub.status ?? "");
        nextStatus = status === "active" || status === "trialing" ? "active" : status === "past_due" ? "past_due" : "canceled";
        if (status === "canceled" || status === "unpaid" || status === "incomplete_expired") nextPlan = "free";
        subscriptionId = typeof sub.id === "string" ? sub.id : subscriptionId;
        customerId = typeof sub.customer === "string" ? sub.customer : customerId;
        if (typeof sub.current_period_end === "number") periodEnd = new Date(sub.current_period_end * 1000).toISOString();
      } else if (event.type === "customer.subscription.deleted") {
        nextPlan = "free";
        nextStatus = "canceled";
      } else {
        await tx.query(
          `insert into billing_events (event_id, org_id, event_type, stripe_created) values ($1,$2,$3,$4) on conflict do nothing`,
          [event.id, orgId, event.type, eventCreated],
        );
        return { ok: true, applied: false, reason: "ignored event type", orgId, plan: current.plan };
      }

      await tx.query(
        `insert into company_plans (org_id, plan, status, stripe_customer_id, stripe_subscription_id, current_period_end, last_event_created, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7, now())
         on conflict (org_id) do update set
           plan=excluded.plan,
           status=excluded.status,
           stripe_customer_id=coalesce(excluded.stripe_customer_id, company_plans.stripe_customer_id),
           stripe_subscription_id=coalesce(excluded.stripe_subscription_id, company_plans.stripe_subscription_id),
           current_period_end=coalesce(excluded.current_period_end, company_plans.current_period_end),
           last_event_created=excluded.last_event_created,
           updated_at=now()`,
        [orgId, nextPlan, nextStatus, customerId, subscriptionId, periodEnd, eventCreated],
      );
      await tx.query(
        `insert into billing_events (event_id, org_id, event_type, stripe_created) values ($1,$2,$3,$4) on conflict do nothing`,
        [event.id, orgId, event.type, eventCreated],
      );
      return { ok: true, applied: true, reason: "applied", orgId, plan: nextPlan };
    });
  });
}

// --- Stripe signature verification (v1) ---
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const DEFAULT_STRIPE_WEBHOOK_TOLERANCE_SECONDS = 300;

export async function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  toleranceSeconds = DEFAULT_STRIPE_WEBHOOK_TOLERANCE_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!header || !secret) return false;
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => {
    const i = p.indexOf("=");
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  }));
  const t = parts["t"];
  const v1 = parts["v1"];
  if (!t || !v1) return false;
  const timestamp = Number(t);
  if (!Number.isFinite(timestamp) || !Number.isInteger(timestamp) || timestamp <= 0) return false;
  // Reject expired timestamps and timestamps unreasonably far in the future.
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = await hmacSha256Hex(secret, `${t}.${rawBody}`);
  return timingSafeEqual(expected, v1);
}

export type CreateCheckoutArgs = {
  stripeSecretKey: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  orgId: string;
  plan: PlanName;
  customerEmail?: string;
};

export async function createStripeCheckoutSession(args: CreateCheckoutArgs): Promise<{ id: string; url: string }> {
  const body = new URLSearchParams();
  body.set("mode", "subscription");
  body.set("success_url", args.successUrl);
  body.set("cancel_url", args.cancelUrl);
  body.set("line_items[0][price]", args.priceId);
  body.set("line_items[0][quantity]", "1");
  body.set("client_reference_id", args.orgId);
  body.set("metadata[org_id]", args.orgId);
  body.set("metadata[plan]", args.plan);
  body.set("subscription_data[metadata][org_id]", args.orgId);
  body.set("subscription_data[metadata][plan]", args.plan);
  if (args.customerEmail) body.set("customer_email", args.customerEmail);
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${args.stripeSecretKey}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const json = await res.json() as any;
  if (!res.ok) throw new Error(`Stripe checkout failed: ${json?.error?.message ?? res.status}`);
  return { id: String(json.id), url: String(json.url) };
}

export function priceIdForPlan(plan: PlanName, env: Record<string, string | undefined>): string | null {
  if (plan === "pro") return env.STRIPE_PRICE_PRO?.trim() || null;
  if (plan === "team") return env.STRIPE_PRICE_TEAM?.trim() || null;
  return null;
}

export function billingPortalOrUpgradeMessage(plan: CompanyPlan, upgradeUrl?: string | null): string {
  const p = planForName(plan.plan);
  const lines = [
    `Plan: ${p.label} (${p.name})`,
    `Status: ${plan.status}`,
    `Monthly tool-call limit: ${p.monthlyToolCalls}`,
  ];
  if (upgradeUrl) lines.push(`Upgrade: ${upgradeUrl}`);
  return lines.join("\n");
}

export function isUpgradeToolName(name: string): boolean {
  return name === "upgrade_plan" || name === "get_my_plan";
}
