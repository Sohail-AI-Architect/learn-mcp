import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { planForName, verifyStripeSignature } from "../src/billing";
import { requireRole } from "../src/tenant";

describe("Step 21 billing", () => {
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
});

it("accepts rotating webhook signatures but rejects stale or altered events", async () => {
  const secret = crypto.randomUUID();
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  for (const t of [now, now - 600, now + 600]) {
    const raw = await crypto.subtle.sign("HMAC", key, bytes.encode(String(t) + ".{}"));
    const hex = Array.from(new Uint8Array(raw), b => b.toString(16).padStart(2, "0")).join("");
    const header = "t=" + t + ",v1=" + hex + ",v1=other";
    expect(await verifyStripeSignature("{}", header, secret)).toBe(t === now);
    expect(await verifyStripeSignature("[]", header, secret)).toBe(false);
  }
});
