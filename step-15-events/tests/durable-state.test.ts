import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { tenantObjectName } from "../src/tenant";
import type { UserState } from "../src/user-state";

type TestEnv = {
  USER_STATE: DurableObjectNamespace<UserState>;
};

function getEnv(): TestEnv {
  return env as unknown as TestEnv;
}

describe("Durable Object per-user state", () => {
  it("names objects by verified org + user (same user in different orgs never share)", () => {
    const a = tenantObjectName({ orgId: "org_a", userId: "user_1" });
    const b = tenantObjectName({ orgId: "org_b", userId: "user_1" });
    const c = tenantObjectName({ orgId: "org_a", userId: "user_2" });
    expect(a).toBe("org:org_a:user:user_1");
    expect(b).toBe("org:org_b:user:user_1");
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it("draft is isolated per user and survives multiple calls", async () => {
    const e = getEnv();
    const stubA = e.USER_STATE.get(e.USER_STATE.idFromName(tenantObjectName({ orgId: "orgA", userId: "u1" })));
    const stubB = e.USER_STATE.get(e.USER_STATE.idFromName(tenantObjectName({ orgId: "orgB", userId: "u1" })));

    await stubA.clearDraft();
    await stubB.clearDraft();

    const d1 = await stubA.addToDraft({ customer_id: "cust-1", product_id: "prod-1", quantity: 2 });
    expect(d1.customer_id).toBe("cust-1");
    expect(d1.items).toHaveLength(1);
    expect(d1.items[0]).toEqual({ product_id: "prod-1", quantity: 2 });

    const d2 = await stubA.addToDraft({ product_id: "prod-2", quantity: 1 });
    expect(d2.items).toHaveLength(2);

    const viewA = await stubA.viewDraft();
    expect(viewA.items).toHaveLength(2);
    // same userId but different org => different object, empty draft
    const viewB = await stubB.viewDraft();
    expect(viewB.items).toHaveLength(0);
    expect(viewB.customer_id).toBeNull();

    const cleared = await stubA.clearDraft();
    expect(cleared.cleared).toBe(true);
    const after = await stubA.viewDraft();
    expect(after.items).toHaveLength(0);
  });

  it("enforces per-user write rate limit (20/min) and isolates by user", async () => {
    const e = getEnv();
    const stub = e.USER_STATE.get(e.USER_STATE.idFromName(tenantObjectName({ orgId: "orgRL", userId: "u-rate" })));
    const other = e.USER_STATE.get(e.USER_STATE.idFromName(tenantObjectName({ orgId: "orgRL", userId: "u-other" })));

    // consume 20 allowed calls
    for (let i = 0; i < 20; i++) {
      const r = await stub.consumeWriteRateLimit();
      expect(r.allowed).toBe(true);
    }
    const blocked = await stub.consumeWriteRateLimit();
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);

    // different user is unaffected
    const otherResult = await other.consumeWriteRateLimit();
    expect(otherResult.allowed).toBe(true);
  });

  it("submit flow: getDraftForSubmit requires customer and items; markSubmitted clears only matching draft", async () => {
    const e = getEnv();
    const stub = e.USER_STATE.get(e.USER_STATE.idFromName(tenantObjectName({ orgId: "orgS", userId: "u-submit" })));
    await stub.clearDraft();

    await stub.getDraftForSubmit().then(() => { throw new Error("expected throw"); }, (err: any) => {
      expect(String(err.message || err)).toMatch(/missing customer_id/i);
    });
    await stub.addToDraft({ product_id: "p1", quantity: 1 });
    await stub.getDraftForSubmit().then(() => { throw new Error("expected throw"); }, (err: any) => {
      expect(String(err.message || err)).toMatch(/missing customer_id/i);
    });

    await stub.setCustomer("cust-9");
    const draft = await stub.getDraftForSubmit();
    expect(draft.customer_id).toBe("cust-9");
    expect(draft.items.length).toBe(1);

    // stale markSubmitted should not clear
    const stale = await stub.markSubmitted(draft.updatedAt - 1);
    expect(stale.cleared).toBe(false);
    const stillThere = await stub.viewDraft();
    expect(stillThere.items.length).toBe(1);

    const ok = await stub.markSubmitted(draft.updatedAt);
    expect(ok.cleared).toBe(true);
    const gone = await stub.viewDraft();
    expect(gone.items.length).toBe(0);
  });
});
