import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { BillingUsage } from "../src/billing-usage";
import { planForName, verifyStripeSignature, DEFAULT_STRIPE_WEBHOOK_TOLERANCE_SECONDS } from "../src/billing";
import { requireRole } from "../src/tenant";

async function stripeSignatureHeader(secret: string, timestamp: number, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const v1 = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${v1}`;
}

describe("Step 20 billing", () => {
  it("twenty tool calls at once can't go past the usage limit (DO counts them one at a time)", async () => {
    const id = env.BILLING_USAGE.idFromName("org:test-concurrency-" + Date.now());
    const stub = env.BILLING_USAGE.get(id);
    const limit = 5;
    const results = await Promise.all(Array.from({ length: 20 }, () => (stub as any).checkAndConsume("2026-12", limit, 1)));
    const allowed = results.filter((r: any) => r.allowed).length;
    const denied = results.filter((r: any) => !r.allowed).length;
    expect(allowed).toBe(5);
    expect(denied).toBe(15);
    const final = await (stub as any).getUsage("2026-12");
    expect(final.used).toBe(5);
  });

  it("a member who isn't an owner or admin is refused by the role check (upgrade_plan requires owner/admin)", () => {
    expect(() => requireRole({ role: "member" } as any, ["owner", "admin"], "upgrade_plan")).toThrow(/Forbidden/);
    expect(() => requireRole({ role: "owner" } as any, ["owner", "admin"], "upgrade_plan")).not.toThrow();
    expect(() => requireRole({ role: "admin" } as any, ["owner", "admin"], "upgrade_plan")).not.toThrow();
  });

  it("plan limits are defined for free/pro/team", () => {
    expect(planForName("free").monthlyToolCalls).toBe(50);
    expect(planForName("pro").monthlyToolCalls).toBe(500);
    expect(planForName("team").monthlyToolCalls).toBe(2000);
  });

  it("Stripe signature: accepts valid signature within tolerance", async () => {
    const secret = "whsec_test";
    const rawBody = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const now = 1_700_000_000;
    const header = await stripeSignatureHeader(secret, now - 30, rawBody);
    await expect(verifyStripeSignature(rawBody, header, secret, DEFAULT_STRIPE_WEBHOOK_TOLERANCE_SECONDS, now)).resolves.toBe(true);
  });

  it("Stripe signature: rejects expired timestamp", async () => {
    const secret = "whsec_test";
    const rawBody = "{\"ok\":true}";
    const now = 1_700_000_000;
    const header = await stripeSignatureHeader(secret, now - 301, rawBody);
    await expect(verifyStripeSignature(rawBody, header, secret, 300, now)).resolves.toBe(false);
  });

  it("Stripe signature: rejects future timestamp beyond tolerance", async () => {
    const secret = "whsec_test";
    const rawBody = "{\"ok\":true}";
    const now = 1_700_000_000;
    const header = await stripeSignatureHeader(secret, now + 301, rawBody);
    await expect(verifyStripeSignature(rawBody, header, secret, 300, now)).resolves.toBe(false);
  });

  it("Stripe signature: rejects invalid signature and malformed header", async () => {
    const secret = "whsec_test";
    const rawBody = "{\"ok\":true}";
    const now = 1_700_000_000;
    const valid = await stripeSignatureHeader(secret, now, rawBody);
    const bad = valid.replace(/v1=[a-f0-9]+/, "v1=deadbeef");
    await expect(verifyStripeSignature(rawBody, bad, secret, 300, now)).resolves.toBe(false);
    await expect(verifyStripeSignature(rawBody, "t=not-a-number,v1=abc", secret, 300, now)).resolves.toBe(false);
    await expect(verifyStripeSignature(rawBody, null, secret, 300, now)).resolves.toBe(false);
  });
});
