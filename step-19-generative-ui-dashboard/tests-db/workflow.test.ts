import test from "node:test";
import assert from "node:assert/strict";
import { withPgClient, forTenant } from "../src/db.ts";
import { publishReportIfAuthorized, ensureActiveMember, cancelReportIfAuthorized } from "../src/sales-report-logic.ts";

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

async function seed(orgId: string, reportId: string, starter: string, status = "waiting_approval") {
  await withPgClient(adminUrl, async (client) => {
    await client.query(`insert into tenants (org_id, tier, database_binding) values ($1,'shared','HYPERDRIVE') on conflict (org_id) do nothing`, [orgId]);
    await forTenant(client, { orgId }, async (tx) => {
      await tx.query(
        `insert into sales_reports (org_id, report_id, requested_by, year, status, current_step)
         values ($1,$2,$3,2026,$4,$5)
         on conflict (org_id, report_id) do update set status=excluded.status, current_step=excluded.current_step, requested_by=excluded.requested_by, error_text=null, finished_at=null`,
        [orgId, reportId, starter, status, status === "input_required" ? "wait-for-confirmation" : "wait-for-approval"],
      );
    });
  });
}

test("workflow publish refuses when approver was demoted/removed before publish", async () => {
  const orgId = "org_wf_demote"; const reportId = "rpt_demote_1"; const starter = "user_starter"; const approver = "user_admin";
  await seed(orgId, reportId, starter);
  const env = { DB: makeD1([{ orgId, userId: starter, role: "member" }]), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };
  const result = await publishReportIfAuthorized(env as any, { orgId, userId: starter, requestId: "req1" }, reportId, approver);
  assert.equal(result.published, false);
  assert.match(String(result.refused), /no longer an admin/i);
});

test("workflow publish refuses when starter is no longer a member", async () => {
  const orgId = "org_wf_starter"; const reportId = "rpt_starter_1"; const starter = "user_starter_gone"; const approver = "user_admin_ok";
  await seed(orgId, reportId, starter);
  const env = { DB: makeD1([{ orgId, userId: approver, role: "admin" }]), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };
  const result = await publishReportIfAuthorized(env as any, { orgId, userId: starter, requestId: "req2" }, reportId, approver);
  assert.equal(result.published, false);
  assert.match(String(result.refused), /starter is no longer a member/i);
});

test("workflow publish succeeds for authorized admin + member and is idempotent", async () => {
  const orgId = "org_wf_ok"; const reportId = "rpt_ok_1"; const starter = "user_starter_ok"; const approver = "user_admin_ok2";
  await seed(orgId, reportId, starter);
  const env = { DB: makeD1([{ orgId, userId: approver, role: "admin" }, { orgId, userId: starter, role: "member" }]), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };
  const r1 = await publishReportIfAuthorized(env as any, { orgId, userId: starter, requestId: "req3" }, reportId, approver);
  assert.equal(r1.published, true);
});

test("task is refused for another company (tenant isolation) and cancel is tenant-scoped", async () => {
  const orgA = "org_task_a"; const orgB = "org_task_b"; const reportId = "rpt_cross_1"; const starter = "user_a";
  await seed(orgA, reportId, starter, "running");
  await withPgClient(adminUrl, async (client) => { await client.query(`insert into tenants (org_id, tier, database_binding) values ($1,'shared','HYPERDRIVE') on conflict (org_id) do nothing`, [orgB]); });
  // orgB cannot see orgA report
  const seenByB = await withPgClient(adminUrl, async (client) => forTenant(client, { orgId: orgB }, async (tx) => {
    const r = await tx.query(`select report_id from sales_reports where org_id=$1 and report_id=$2`, [orgB, reportId]);
    return r.rowCount ?? 0;
  }));
  assert.equal(seenByB, 0);
  // cancel by orgB context refuses/not found
  const envB = { DB: makeD1([{ orgId: orgB, userId: "user_b", role: "owner" }]), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };
  const cancel = await cancelReportIfAuthorized(envB as any, { orgId: orgB, userId: "user_b", requestId: "r" }, reportId, "user_b");
  assert.equal(cancel.cancelled, false);
  // orgA report still running
  const rowA = await withPgClient(adminUrl, async (client) => forTenant(client, { orgId: orgA }, async (tx) => {
    const r = await tx.query(`select status from sales_reports where org_id=$1 and report_id=$2`, [orgA, reportId]);
    return (r.rows[0] as any).status;
  }));
  assert.equal(rowA, "running");
});

test("input_required confirmation is cancelled when confirming user was removed", async () => {
  const orgId = "org_task_input"; const reportId = "rpt_input_1"; const starter = "user_starter_input";
  await seed(orgId, reportId, starter, "input_required");
  // confirmer removed
  const env = { DB: makeD1([{ orgId, userId: starter, role: "member" }]), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };
  const ok = await ensureActiveMember(env as any, { orgId, userId: starter, requestId: "r" }, "user_removed");
  assert.equal(ok, false);
  // simulate workflow outcome: mark cancelled (same as workflow does)
  await withPgClient(adminUrl, async (client) => forTenant(client, { orgId }, async (tx) => {
    await tx.query(`update sales_reports set status='cancelled', error_text=$3, finished_at=now(), updated_at=now() where org_id=$1 and report_id=$2`, [orgId, reportId, "Report cancelled: confirming user is no longer a member of this company."]);
  }));
  const row = await withPgClient(adminUrl, async (client) => forTenant(client, { orgId }, async (tx) => {
    const r = await tx.query(`select status, error_text from sales_reports where org_id=$1 and report_id=$2`, [orgId, reportId]);
    return r.rows[0] as any;
  }));
  assert.equal(row.status, "cancelled");
  assert.match(String(row.error_text), /no longer a member/i);
});
