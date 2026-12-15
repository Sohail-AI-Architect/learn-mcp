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

export async function ensureActiveMember(env: ReportEnv, envelope: TenantEnvelope, userId: string): Promise<boolean> {
  const tenant = await resolveTenant(env.DB, env.HYPERDRIVE.connectionString, {
    sub: userId,
    org_id: envelope.orgId,
  }).catch(() => null);
  return !!tenant && ["owner", "admin", "member"].includes(tenant.role) && tenant.orgId === envelope.orgId;
}

export async function ensureActiveAdmin(env: ReportEnv, envelope: TenantEnvelope, userId: string): Promise<boolean> {
  const tenant = await resolveTenant(env.DB, env.HYPERDRIVE.connectionString, {
    sub: userId,
    org_id: envelope.orgId,
  }).catch(() => null);
  return !!tenant && ["owner", "admin"].includes(tenant.role) && tenant.orgId === envelope.orgId;
}

export async function publishReportIfAuthorized(
  env: ReportEnv,
  envelope: TenantEnvelope,
  reportId: string,
  approvedBy: string,
): Promise<{ published: boolean; refused?: string }> {
  const approverOk = await ensureActiveAdmin(env, envelope, approvedBy);
  const starterOk = await ensureActiveMember(env, envelope, envelope.userId);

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

export async function cancelReportIfAuthorized(
  env: ReportEnv,
  envelope: TenantEnvelope,
  reportId: string,
  requestedBy: string,
): Promise<{ cancelled: boolean; refused?: string }> {
  // Caller must be same-company member (and starter/owner/admin is fine; keep simple: active member)
  const callerOk = await ensureActiveMember(env, envelope, requestedBy);
  if (!callerOk) return { cancelled: false, refused: "Caller is no longer a member of this company." };

  const connectionString = await getConnectionStringForOrg(env, envelope.orgId);
  return withPgClient(connectionString, async (client) =>
    forTenant(client, { orgId: envelope.orgId }, async (tx) => {
      const r = await tx.query(
        `select requested_by, status from sales_reports where org_id=$1 and report_id=$2`,
        [envelope.orgId, reportId],
      );
      if (r.rowCount !== 1) return { cancelled: false, refused: "Report not found." };
      const row = r.rows[0] as { requested_by: string; status: string };
      const isStarter = row.requested_by === requestedBy;
      const isAdmin = await ensureActiveAdmin(env, envelope, requestedBy);
      if (!isStarter && !isAdmin) return { cancelled: false, refused: "Only the starter or an admin can cancel this task." };
      if (["completed", "refused", "failed", "cancelled"].includes(row.status)) return { cancelled: true };
      await tx.query(
        `update sales_reports set status='cancelled', current_step='cancelled', error_text=$3, updated_at=now(), finished_at=now() where org_id=$1 and report_id=$2`,
        [envelope.orgId, reportId, "Cancelled by user."],
      );
      return { cancelled: true };
    }),
  );
}
