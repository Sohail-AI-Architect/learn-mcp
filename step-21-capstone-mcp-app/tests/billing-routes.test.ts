import { describe, expect, it } from "vitest";
import worker from "../src/index";

function getEnv() {
  return {
    DB: {} as D1Database,
    BETTER_AUTH_SECRET: "test-secret-at-least-32-chars-long-0000",
    BETTER_AUTH_URL: "https://example.com",
    HYPERDRIVE: { connectionString: "" } as Hyperdrive,
    HYPERDRIVE_DEDICATED: { connectionString: "" } as Hyperdrive,
    SETTINGS_CACHE: { get: async () => null, put: async () => {}, delete: async () => {} } as unknown as KVNamespace,
    AI: { run: async () => { throw new Error("AI should not be called"); } },
    EMBEDDING_MODE: "test",
    USER_STATE: {} as any,
  } as any;
}

describe("billing return routes", () => {
  it("GET /billing/success returns clear non-confirmation message", async () => {
    const dbGuard = new Proxy({} as D1Database, {
      get() {
        throw new Error("billing return route must not access the billing database");
      },
    });
    const env = { ...getEnv(), DB: dbGuard } as any;
    const res = await worker.fetch(new Request("https://example.com/billing/success?session_id=cs_test_123"), env, {} as ExecutionContext);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Checkout returned");
    expect(html).toContain("does not confirm payment");
    expect(html).toContain("verifies the Stripe webhook");
    expect(html).toContain("webhook confirmation");
    expect(html).not.toContain("cs_test_123");
    expect(html).not.toContain("whsec");
  });

  it("GET /billing/cancel returns cancellation message", async () => {
    const res = await worker.fetch(new Request("https://example.com/billing/cancel"), getEnv(), {} as ExecutionContext);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Checkout canceled");
    expect(html).toContain("No payment was completed");
  });

  it("GET /billing/upgrade shows only an allowlisted plan and no sensitive data", async () => {
    const res = await worker.fetch(new Request("https://example.com/billing/upgrade?plan=pro&secret=sk_test_123"), getEnv(), {} as ExecutionContext);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Plan upgrade");
    expect(html).toContain("Requested plan:</strong> pro");
    expect(html).toContain("only after verified Stripe webhook confirmation");
    expect(html).not.toContain("sk_test_123");
    expect(html).not.toContain("secret=");
  });

  it("GET /billing/upgrade ignores unknown plan values", async () => {
    const res = await worker.fetch(new Request("https://example.com/billing/upgrade?plan=enterprise"), getEnv(), {} as ExecutionContext);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).not.toContain("enterprise");
    expect(html).not.toContain("Requested plan:");
  });
});
