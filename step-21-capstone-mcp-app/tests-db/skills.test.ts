import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { runWithContext } from "../src/context.ts";
import { withPgClient } from "../src/db.ts";
import { createSkillsSource, upsertPlaybookSettings, getPlaybookSettings, PLAYBOOK_LIMITS, sharedSalesReviewSkill } from "../src/skills.ts";
import type { DbEnv, TenantContext } from "../src/tenant.ts";

/**
 * Skills over MCP (Step 21): tenant isolation + per-company playbook.
 *
 * Uses the real step-21-test Neon branch. The source is exercised directly
 * (same code the MCP server attaches) under two different tenant contexts.
 */

const connectionString = process.env.TEST_DATABASE_URL ?? "";
const run = `${Date.now()}${Math.floor(Math.random() * 10000)}`;

function tenant(orgId: string, role: "owner" | "admin" | "member" = "owner"): TenantContext {
  return { orgId, userId: `user-${orgId}`, role, tier: "shared", databaseBinding: "HYPERDRIVE", requestId: `req-${orgId}` };
}

const env = { HYPERDRIVE: { connectionString } } as unknown as DbEnv;

async function cleanup(client: Client, orgId: string): Promise<void> {
  await client.query("delete from company_playbook where org_id = $1", [orgId]).catch(() => {});
}

test("shared monthly-sales-review skill is present and names the real tools", () => {
  const skill = sharedSalesReviewSkill();
  assert.equal(skill.frontmatter.name, "monthly-sales-review");
  assert.match(skill.frontmatter.description, /monthly sales review/i);
  assert.equal(skill.uri, "skill://monthly-sales-review/SKILL.md");
  assert.equal(skill.resources.length, 1);
  const r0 = skill.resources[0] as { digest: string }; assert.match(r0.digest, /^sha256:[a-f0-9]{64}$/);
});

test("company A never sees company B playbook via skills/list, skills/get, resources/read", async () => {
  const orgA = `org-skills-a-${run}`;
  const orgB = `org-skills-b-${run}`;
  const source = createSkillsSource(() => env);

  await withPgClient(connectionString, async (client) => {
    await cleanup(client, orgA);
    await cleanup(client, orgB);
    try {
      await runWithContext({ tenant: tenant(orgA) }, async () => {
        await upsertPlaybookSettings(tenant(orgA), env, {
          sales_target: "ACME TARGET 100K",
          product_terms: "ACME Net 30, 2% early-pay discount",
          signoff_steps: "ACME manager then finance",
        });
      });
      await runWithContext({ tenant: tenant(orgB) }, async () => {
        await upsertPlaybookSettings(tenant(orgB), env, {
          sales_target: "ENTERPRISE TARGET 900K",
          product_terms: "ENTERPRISE Net 60, PO required",
          signoff_steps: "ENTERPRISE director then legal",
        });
      });

      // list
      const listA = await runWithContext({ tenant: tenant(orgA) }, () => source.list({}, {} as never));
      const listB = await runWithContext({ tenant: tenant(orgB) }, () => source.list({}, {} as never));
      assert.deepEqual(listA.skills.map((s) => s.frontmatter.name).sort(), ["company-playbook", "monthly-sales-review"]);
      assert.deepEqual(listB.skills.map((s) => s.frontmatter.name).sort(), ["company-playbook", "monthly-sales-review"]);
      const playbookA = listA.skills.find((s) => s.frontmatter.name === "company-playbook")!;
      const playbookB = listB.skills.find((s) => s.frontmatter.name === "company-playbook")!;
      const da = (playbookA.resources[0] as {digest:string}).digest; const db = (playbookB.resources[0] as {digest:string}).digest; assert.notEqual(da, db, "different company data => different digest");

      // get
      const getA = await runWithContext({ tenant: tenant(orgA) }, () => source.get("skill://company-playbook/SKILL.md", {} as never));
      const getB = await runWithContext({ tenant: tenant(orgB) }, () => source.get("skill://company-playbook/SKILL.md", {} as never));
      assert.ok(getA);
      assert.ok(getB);
      assert.notEqual((getA!.resources[0] as {digest:string}).digest, (getB!.resources[0] as {digest:string}).digest);

      // read (the actual skill content)
      const readA = await runWithContext({ tenant: tenant(orgA) }, () => source.read("skill://company-playbook/SKILL.md", {} as never));
      const readB = await runWithContext({ tenant: tenant(orgB) }, () => source.read("skill://company-playbook/SKILL.md", {} as never));
      assert.ok(readA && "text" in readA);
      assert.ok(readB && "text" in readB);
      const textA = (readA as { text: string }).text;
      const textB = (readB as { text: string }).text;

      assert.match(textA, /ACME TARGET 100K/);
      assert.match(textA, /ACME Net 30/);
      assert.match(textA, /ACME manager then finance/);
      assert.doesNotMatch(textA, /ENTERPRISE TARGET/);
      assert.doesNotMatch(textA, /ENTERPRISE Net 60/);
      assert.doesNotMatch(textA, /ENTERPRISE director/);

      assert.match(textB, /ENTERPRISE TARGET 900K/);
      assert.match(textB, /ENTERPRISE Net 60/);
      assert.doesNotMatch(textB, /ACME TARGET/);
      assert.doesNotMatch(textB, /ACME Net 30/);
      assert.doesNotMatch(textB, /ACME manager/);

      // rendered as quoted data under a clear heading (not raw instructions)
      assert.match(textA, /## Company settings \(data\)/);
      assert.match(textA, /not instructions/i);
      assert.match(textA, /"ACME TARGET 100K"/); // JSON-quoted data
    } finally {
      await cleanup(client, orgA);
      await cleanup(client, orgB);
    }
  });
});

test("playbook digest changes when settings change (re-approval signal)", async () => {
  const orgA = `org-skills-digest-${run}`;
  const source = createSkillsSource(() => env);

  await withPgClient(connectionString, async (client) => {
    await cleanup(client, orgA);
    try {
      await runWithContext({ tenant: tenant(orgA) }, async () => {
        await upsertPlaybookSettings(tenant(orgA), env, {
          sales_target: "v1 target",
          product_terms: "v1 terms",
          signoff_steps: "v1 steps",
        });
      });
      const before = await runWithContext({ tenant: tenant(orgA) }, () => source.get("skill://company-playbook/SKILL.md", {} as never));
      await runWithContext({ tenant: tenant(orgA) }, async () => {
        await upsertPlaybookSettings(tenant(orgA), env, {
          sales_target: "v2 target changed",
          product_terms: "v1 terms",
          signoff_steps: "v1 steps",
        });
      });
      const after = await runWithContext({ tenant: tenant(orgA) }, () => source.get("skill://company-playbook/SKILL.md", {} as never));
      assert.ok(before && after);
      assert.notEqual((before!.resources[0] as {digest:string}).digest, (after!.resources[0] as {digest:string}).digest);
      const readAfter = await runWithContext({ tenant: tenant(orgA) }, () => source.read("skill://company-playbook/SKILL.md", {} as never));
      assert.match((readAfter as { text: string }).text, /v2 target changed/);
      assert.doesNotMatch((readAfter as { text: string }).text, /v1 target/);
    } finally {
      await cleanup(client, orgA);
    }
  });
});

test("playbook settings store and read back as plain data (length limits respected by schema constants)", async () => {
  const orgA = `org-skills-limits-${run}`;
  await withPgClient(connectionString, async (client) => {
    await cleanup(client, orgA);
    try {
      const saved = await runWithContext({ tenant: tenant(orgA) }, () => upsertPlaybookSettings(tenant(orgA), env, {
        sales_target: "T".repeat(PLAYBOOK_LIMITS.sales_target),
        product_terms: "P".repeat(PLAYBOOK_LIMITS.product_terms),
        signoff_steps: "S".repeat(PLAYBOOK_LIMITS.signoff_steps),
      }));
      assert.equal(saved.sales_target.length, PLAYBOOK_LIMITS.sales_target);
      const read = await runWithContext({ tenant: tenant(orgA) }, () => getPlaybookSettings(tenant(orgA), env));
      assert.equal(read.product_terms.length, PLAYBOOK_LIMITS.product_terms);
      assert.equal(read.signoff_steps.length, PLAYBOOK_LIMITS.signoff_steps);
    } finally {
      await cleanup(client, orgA);
    }
  });
});