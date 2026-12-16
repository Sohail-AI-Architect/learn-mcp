import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PLAYBOOK_LIMITS, SHARED_SKILL_MD, sharedSalesReviewSkill } from "../src/skills";
import { requireRole } from "../src/tenant";
import type { TenantContext } from "../src/tenant";

const member: TenantContext = { orgId: "org_acme", userId: "u1", role: "member", tier: "shared", databaseBinding: "HYPERDRIVE", requestId: "r1" };
const admin: TenantContext = { ...member, role: "admin" };
const owner: TenantContext = { ...member, role: "owner" };

describe("step-21 skills", () => {
  it("shared monthly-sales-review skill names real tools and has a digest", () => {
    const s = sharedSalesReviewSkill();
    expect(s.frontmatter.name).toBe("monthly-sales-review");
    expect(s.uri).toBe("skill://monthly-sales-review/SKILL.md");
    expect(s.frontmatter.description).toMatch(/monthly sales review/i);
    // mentions the real tools
    expect(SHARED_SKILL_MD).toContain("show_sales_dashboard");
    expect(SHARED_SKILL_MD).toContain("get_sales_summary");
    expect(SHARED_SKILL_MD).toContain("list_orders");
    const r0 = s.resources[0] as { digest: string; size: number };
    expect(r0.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(r0.size).toBeGreaterThan(10);
  });

  it("playbook limits are tight and reject oversized inputs", () => {
    const schema = z.object({
      sales_target: z.string().trim().max(PLAYBOOK_LIMITS.sales_target),
      product_terms: z.string().trim().max(PLAYBOOK_LIMITS.product_terms),
      signoff_steps: z.string().trim().max(PLAYBOOK_LIMITS.signoff_steps),
    });
    expect(PLAYBOOK_LIMITS.sales_target).toBeLessThanOrEqual(280);
    expect(PLAYBOOK_LIMITS.product_terms).toBeLessThanOrEqual(600);
    expect(PLAYBOOK_LIMITS.signoff_steps).toBeLessThanOrEqual(600);

    const ok = schema.safeParse({ sales_target: "ok", product_terms: "ok", signoff_steps: "ok" });
    expect(ok.success).toBe(true);

    const tooBig = schema.safeParse({ sales_target: "x".repeat(PLAYBOOK_LIMITS.sales_target + 1), product_terms: "ok", signoff_steps: "ok" });
    expect(tooBig.success).toBe(false);
    const tooBig2 = schema.safeParse({ sales_target: "ok", product_terms: "p".repeat(PLAYBOOK_LIMITS.product_terms + 1), signoff_steps: "ok" });
    expect(tooBig2.success).toBe(false);
  });

  it("non-admin cannot update company playbook (403-style role guard)", () => {
    expect(() => requireRole(member, ["owner", "admin"], "update_company_playbook")).toThrow();
    try {
      requireRole(member, ["owner", "admin"], "update_company_playbook");
    } catch (e: any) {
      expect(e.name).toBe("ForbiddenError");
      expect(e.message).toMatch(/requires one of/);
      expect(e.message).toMatch(/update_company_playbook/);
    }
    // admin/owner allowed
    expect(() => requireRole(admin, ["owner", "admin"], "update_company_playbook")).not.toThrow();
    expect(() => requireRole(owner, ["owner", "admin"], "update_company_playbook")).not.toThrow();
  });
});