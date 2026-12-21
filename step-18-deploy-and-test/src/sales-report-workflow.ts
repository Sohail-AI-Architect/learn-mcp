import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { forTenant, withPgClient } from "./db.ts";
import {
  ensureActiveMember,
  getConnectionStringForOrg,
  publishReportIfAuthorized,
  upsertReportStatus,
  type ReportEnv,
  type SalesReportParams,
} from "./sales-report-logic.ts";

type ReportSummary = {
  reportId: string;
  year: number;
  totalOrders: number;
  totalRevenue: number;
  byMonth: Array<{ month: string; orders: number; revenue: number }>;
  topProducts: Array<{ product_id: string; name: string; revenue: number }>;
  topCustomers: Array<{ customer_id: string; name: string; revenue: number }>;
};

export class SalesReportWorkflow extends WorkflowEntrypoint<ReportEnv, SalesReportParams> {
  async run(event: WorkflowEvent<SalesReportParams>, step: WorkflowStep) {
    const { envelope, reportId, year } = event.payload;

    await upsertReportStatus(this.env, envelope, reportId, { status: "running", currentStep: "load-year-orders", errorText: null });

    const orders = await step.do("load-year-orders", async () => {
      const connectionString = await getConnectionStringForOrg(this.env, envelope.orgId);
      return withPgClient(connectionString, async (client) =>
        forTenant(client, { orgId: envelope.orgId }, async (tx) => {
          const r = await tx.query(
            `select o.order_id, o.customer_id, c.name as customer_name, o.ordered_at,
                    oi.product_id, p.name as product_name,
                    (oi.quantity * oi.unit_price)::float8 as line_total
             from orders o
             join customers c on c.org_id=o.org_id and c.customer_id=o.customer_id
             join order_items oi on oi.org_id=o.org_id and oi.order_id=o.order_id
             join products p on p.org_id=o.org_id and p.product_id=oi.product_id
             where o.org_id=$1 and extract(year from o.ordered_at) = $2
             order by o.ordered_at asc, o.order_id asc, oi.line_no asc`,
            [envelope.orgId, year],
          );
          return r.rows as Array<{
            order_id: string; customer_id: string; customer_name: string; ordered_at: string;
            product_id: string; product_name: string; line_total: number;
          }>;
        }),
      );
    });

    // For large reports, pause for confirmation (input_required) before spending compute.
    if (orders.length > 100) {
      await upsertReportStatus(this.env, envelope, reportId, {
        status: "input_required",
        currentStep: "wait-for-confirmation",
        summaryText: `Large report: ${orders.length} order lines for ${year}. Confirmation required.`,
      });

      const confirmation = await step.waitForEvent<{ confirmed: boolean; confirmedBy: string }>("wait-for-confirmation", {
        type: "report-confirmed",
        timeout: "1 hour",
      });

      if (!confirmation || !confirmation.payload.confirmed) {
        await step.do("mark-cancelled-unconfirmed", async () => {
          await upsertReportStatus(this.env, envelope, reportId, {
            status: "cancelled",
            currentStep: "wait-for-confirmation",
            errorText: confirmation ? "Report cancelled by user." : "Confirmation timed out.",
            finished: true,
          });
          return { cancelled: true };
        });
        return { status: "cancelled", reportId };
      }

      // Authority at run time: the confirming user must still be an active member of this company.
      const stillMember = await step.do("check-confirmation-authority", async () => {
        const ok = await ensureActiveMember(this.env, envelope, confirmation.payload.confirmedBy);
        if (!ok) {
          await upsertReportStatus(this.env, envelope, reportId, {
            status: "cancelled",
            currentStep: "wait-for-confirmation",
            errorText: "Report cancelled: confirming user is no longer a member of this company.",
            finished: true,
          });
        }
        return { ok };
      });
      if (!stillMember.ok) return { status: "cancelled", reportId, reason: "confirming user removed" };
      await upsertReportStatus(this.env, envelope, reportId, { status: "running", currentStep: "compute-summaries", errorText: null });
    }

    await upsertReportStatus(this.env, envelope, reportId, { status: "running", currentStep: "compute-summaries" });

    const summary = await step.do("compute-summaries", async () => {
      const byMonthMap = new Map<string, { month: string; orders: Set<string>; revenue: number }>();
      const byProduct = new Map<string, { product_id: string; name: string; revenue: number }>();
      const byCustomer = new Map<string, { customer_id: string; name: string; revenue: number }>();
      const orderIds = new Set<string>();
      let totalRevenue = 0;

      for (const row of orders) {
        orderIds.add(row.order_id);
        const rev = Number(row.line_total) || 0;
        totalRevenue += rev;
        const month = new Date(row.ordered_at).toISOString().slice(0, 7);
        const m = byMonthMap.get(month) ?? { month, orders: new Set<string>(), revenue: 0 };
        m.orders.add(row.order_id);
        m.revenue += rev;
        byMonthMap.set(month, m);
        const p = byProduct.get(row.product_id) ?? { product_id: row.product_id, name: row.product_name, revenue: 0 };
        p.revenue += rev;
        byProduct.set(row.product_id, p);
        const c = byCustomer.get(row.customer_id) ?? { customer_id: row.customer_id, name: row.customer_name, revenue: 0 };
        c.revenue += rev;
        byCustomer.set(row.customer_id, c);
      }

      const byMonth = [...byMonthMap.values()].sort((a, b) => a.month.localeCompare(b.month)).map((m) => ({ month: m.month, orders: m.orders.size, revenue: Number(m.revenue.toFixed(2)) }));
      const topProducts = [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5).map((p) => ({ ...p, revenue: Number(p.revenue.toFixed(2)) }));
      const topCustomers = [...byCustomer.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5).map((c) => ({ ...c, revenue: Number(c.revenue.toFixed(2)) }));
      return { reportId, year, totalOrders: orderIds.size, totalRevenue: Number(totalRevenue.toFixed(2)), byMonth, topProducts, topCustomers } as ReportSummary;
    });

    await upsertReportStatus(this.env, envelope, reportId, { status: "running", currentStep: "save-report" });

    await step.do("save-report", async () => {
      const connectionString = await getConnectionStringForOrg(this.env, envelope.orgId);
      await withPgClient(connectionString, async (client) => {
        await forTenant(client, { orgId: envelope.orgId }, async (tx) => {
          await tx.query(
            `update sales_reports
             set report_json = $3::jsonb, summary_text = $4, current_step = 'save-report', status = 'waiting_approval', updated_at = now()
             where org_id = $1 and report_id = $2`,
            [envelope.orgId, reportId, JSON.stringify(summary), `Year ${summary.year}: ${summary.totalOrders} orders, $${summary.totalRevenue.toFixed(2)} revenue.`],
          );
        });
      });
      return { saved: true };
    });

    await upsertReportStatus(this.env, envelope, reportId, { status: "waiting_approval", currentStep: "wait-for-approval", summaryText: `Year ${summary.year}: ${summary.totalOrders} orders, $${summary.totalRevenue.toFixed(2)} revenue.`, reportJson: summary });

    const approval = await step.waitForEvent<{ approvedBy: string }>("wait-for-approval", { type: "report-approved", timeout: "24 hours" });

    if (!approval) {
      await step.do("mark-approval-timeout", async () => {
        await upsertReportStatus(this.env, envelope, reportId, { status: "refused", currentStep: "wait-for-approval", errorText: "Approval timed out after 24 hours. Start a new report if needed.", finished: true });
        return { refused: "timeout" };
      });
      return { status: "refused", reason: "timeout" };
    }

    await upsertReportStatus(this.env, envelope, reportId, { status: "approved", currentStep: "publish-report", approvedBy: approval.payload.approvedBy, errorText: null });

    const publish = await step.do("publish-report", async () => {
      return publishReportIfAuthorized(this.env, envelope, reportId, approval.payload.approvedBy);
    });

    return { status: publish.published ? "completed" : "refused", reportId };
  }
}
