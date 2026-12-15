import { forTenant, withPgClient } from "./db.ts";
import { resolveTenant } from "./tenant.ts";
import type { TenantEnvelope } from "./tenant.ts";

export type SalesReportParams = {
  envelope: TenantEnvelope;
  reportId: string;
  year: number;
};

export type ReportEnv = {
  DB: D1Database;
  HYPERDRIVE: { connectionString: string };
  HYPERDRIVE_DEDICATED: { connectionString: string };
};

export async function getConnectionStringForOrg(env: ReportEnv, orgId: string): Promise<string> {
  const shared = env.HYPERDRIVE.connectionString;
  if (!shared) throw new Error("HYPERDRIVE is not configured.");
  return withPgClient(shared, async (client) => {
    const r = await client.query(
      "select database_binding from tenants where org_id = $1 limit 1",
      [orgId],
    );
    const row = r.rows[0] as { database_binding?: string } | undefined;
    if (!row) throw new Error(`Unknown tenant for org ${orgId}.`);
    const binding = row.database_binding === "HYPERDRIVE_DEDICATED" ? env.HYPERDRIVE_DEDICATED : env.HYPERDRIVE;
    const cs = (binding as { connectionString?: string } | undefined)?.connectionString;
    if (!cs) throw new Error(`Database binding ${row.database_binding} is not configured.`);
    return cs;
  });
}

export async function upsertReportStatus(
  env: ReportEnv,
  envelope: TenantEnvelope,
  reportId: string,
  patch: { status?: string; currentStep?: string | null; summaryText?: string | null; reportJson?: unknown; errorText?: string | null; approvedBy?: string | null; finished?: boolean },
) {
  const connectionString = await getConnectionStringForOrg(env, envelope.orgId);
  await withPgClient(connectionString, async (client) => {
    await forTenant(client, { orgId: envelope.orgId }, async (tx) => {
      await tx.query(
        `update sales_reports
         set status = coalesce($3, status),
             current_step = coalesce($4, current_step),
             summary_text = coalesce($5, summary_text),
             report_json = coalesce($6::jsonb, report_json),
             error_text = $7,
             approved_by = coalesce($8, approved_by),
             updated_at = now(),
             finished_at = case when $9::boolean then now() else finished_at end
         where org_id = $1 and report_id = $2`,
        [
          envelope.orgId,
          reportId,
          patch.status ?? null,
          patch.currentStep ?? null,
          patch.summaryText ?? null,
          patch.reportJson === undefined ? null : JSON.stringify(patch.reportJson),
          patch.errorText ?? null,
          patch.approvedBy ?? null,
          patch.finished ?? false,
        ],
      );
    });
  });
}

export async function publishReportIfAuthorized(
  env: ReportEnv,
  envelope: TenantEnvelope,
  reportId: string,
  approvedBy: string,
): Promise<{ published: boolean; refused?: string }> {
  // Authority at run time: re-check approver is still admin of this company,
  // and the run's starter is still a member. Do this just before publishing.
  const approverTenant = await resolveTenant(env.DB, env.HYPERDRIVE.connectionString, {
    sub: approvedBy,
    org_id: envelope.orgId,
  }).catch(() => null);
  const starterTenant = await resolveTenant(env.DB, env.HYPERDRIVE.connectionString, {
    sub: envelope.userId,
    org_id: envelope.orgId,
  }).catch(() => null);

  const approverOk = !!approverTenant && ["owner", "admin"].includes(approverTenant.role) && approverTenant.orgId === envelope.orgId;
  const starterOk = !!starterTenant && ["owner", "admin", "member"].includes(starterTenant.role) && starterTenant.orgId === envelope.orgId;

  if (!approverOk || !starterOk) {
    const reason = !approverOk
      ? "Publish refused: approver is no longer an admin of this company."
      : "Publish refused: the report starter is no longer a member of this company.";
    await upsertReportStatus(env, envelope, reportId, {
      status: "refused",
      currentStep: "publish-report",
      errorText: reason,
      finished: true,
    });
    return { published: false, refused: reason };
  }

  const connectionString = await getConnectionStringForOrg(env, envelope.orgId);
  await withPgClient(connectionString, async (client) => {
    await forTenant(client, { orgId: envelope.orgId }, async (tx) => {
      // Idempotent publish marker: same run always writes the same final state.
      await tx.query(
        `update sales_reports
         set status='completed', current_step='publish-report', approved_by=$3,
             error_text=null, updated_at=now(), finished_at=coalesce(finished_at, now())
         where org_id=$1 and report_id=$2`,
        [envelope.orgId, reportId, approvedBy],
      );
    });
  });
  return { published: true };
}
