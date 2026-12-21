import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { BillingUsage } from "../src/billing-usage";
import { planForName } from "../src/billing";
import { requireRole } from "../src/tenant";

describe("Step 20 billing", () => {
  it("twenty tool calls at once can't go past the usage limit (DO counts them one at a time)", async () => {
    const id = env.BILLING_USAGE.idFromName("org:test-concurrency-" + Date.now());
    const stub = env.BILLING_USAGE.get(id);
    // @ts-expect-error - DO RPC method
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
