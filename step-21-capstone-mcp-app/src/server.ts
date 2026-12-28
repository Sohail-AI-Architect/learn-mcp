import { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { getTenant } from "./context";
import { isForbidden, requireRole, withTenant, tenantKey, tenantObjectName, type DbEnv } from "./tenant";
import type { UserState } from "./user-state";
import { ensureSeed } from "./seed";
import {
  BUSINESS_QUESTIONS,
  QUESTION_HELP,
  compareDesigns,
  runBusinessQuestion,
} from "./sales";
import { describeSchema } from "./schema";
import { embedText, embedTexts, toVectorLiteral } from "./embeddings";
import { registerUiResources, UI_URIS } from "./ui";
import {
  buildDashboard,
  dashboardText,
  DASHBOARD_INTENTS,
  DASHBOARD_PERIODS,
  ORDER_STATUSES,
  type DashboardWidget,
} from "./dashboard.ts";
import { createSkillsExtension, upsertPlaybookSettings, PLAYBOOK_LIMITS } from "./skills";
import { parseOrdersCsv, chunk, type ImportBatchMessage } from "./imports";
import { enqueueOutboxEvent, listRecentEventsForTenant, newEventId, type EventEnvelope } from "./events.ts";
import { sealConfirmation, verifyConfirmation, markUntrustedText, sanitizeAuditMeta } from "./security.ts";
import { logEvent } from "./observability.ts";
import { toEnvelope } from "./tenant";
import { getCompanyPlan, planForName, monthKey, createStripeCheckoutSession, priceIdForPlan, recordCheckoutSession, type PlanName } from "./billing.ts";
import type { BillingUsage } from "./billing-usage.ts";
import { registerInventoryTools } from "./inventory-tools.ts";

/**
 * Builds a fresh McpServer per request. Identity, the sign-in database and the
 * business database's connection string come from the per-request context set by
 * the authenticated /mcp handler -- never from tool arguments, never from module
 * scope.
 *
 * 100% of Postgres business-data calls go through forTenant(), which opens a
 * transaction and pins app.tenant_id to the verified token's company. RLS is
 * forced on every business table, so even a query outside forTenant fails closed.
 */
export function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-21", version: "0.1.0" });
  const origRegisterTool = (server as any).registerTool.bind(server);
  (server as any).registerTool = (name: string, def: any, handler: any) => {
    const wrapped = async (...args: any[]) => {
      if (name !== "get_my_plan" && name !== "upgrade_plan") {
        await enforceBilling(name);
      }
      return handler(...args);
    };
    return origRegisterTool(name, def, wrapped);
  };

  server.registerTool(
    "get_my_plan",
    {
      title: "Get my company's plan and usage",
      description: "Show the signed-in company's current plan, status, monthly usage, limit, and an upgrade link when available. Read-only. Use this when the user asks about their plan, billing, limits, or remaining usage.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        orgId: z.string(),
        plan: z.string(),
        status: z.string(),
        monthlyToolCallsUsed: z.number(),
        monthlyToolCallsLimit: z.number(),
        month: z.string(),
        upgradeAvailable: z.boolean(),
        upgradeUrl: z.string().nullable(),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const tenant = getTenant();
        const env = getEnv() as any;
        const planRow = await withTenant(tenant, env, async (tx) => getCompanyPlan(tx, tenant.orgId));
        const plan = planForName(planRow.plan);
        const billing = getBillingStub();
        const usage = billing ? await billing.stub.getUsage(monthKey()) : { used: 0, month: monthKey() };
        const hideUpgrades = String(env.CHATGPT_LISTING_MODE ?? "").trim() === "1" || String(env.BILLING_HIDE_UPGRADE_LINKS ?? "").trim() === "1";
        const upgradeUrl = (!hideUpgrades && plan.name !== "team")
          ? new URL("/billing/upgrade", (env.BETTER_AUTH_URL || "https://learn-mcp-step-21.raziasohail1987.workers.dev").trim()).toString()
          : null;
        const text = [
          "Company plan",
          `Plan: ${plan.label} (${plan.name})`,
          `Status: ${planRow.status}`,
          `Usage this month (${usage.month}): ${usage.used}/${plan.monthlyToolCalls} tool calls`,
          `Remaining: ${Math.max(0, plan.monthlyToolCalls - usage.used)}`,
          upgradeUrl ? `Upgrade link (opens outside chat): ${upgradeUrl}` : "Upgrade link: hidden in listing mode / no higher plan.",
          "Note: plan changes apply only after Stripe confirms payment via webhook.",
        ].join("\n");
        return { content: [{ type: "text", text }], structuredContent: { orgId: tenant.orgId, plan: plan.name, status: planRow.status, monthlyToolCallsUsed: usage.used, monthlyToolCallsLimit: plan.monthlyToolCalls, month: usage.month, upgradeAvailable: !!upgradeUrl, upgradeUrl } };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "upgrade_plan",
    {
      title: "Upgrade company plan (admin/owner)",
      description: "Create a Stripe Checkout link for upgrading this company's plan. Only owners/admins may upgrade. Returns a URL-mode elicitation/link that opens outside the chat; card details never pass through chat. The plan changes only after Stripe webhook confirmation.",
      inputSchema: z.object({
        plan: z.enum(["pro", "team"]),
        confirm: z.boolean().optional().describe("Set true only after the user explicitly confirmed they want to open checkout for this plan."),
      }),
      outputSchema: z.object({ ok: z.boolean(), plan: z.string(), checkoutUrl: z.string().nullable(), message: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ plan, confirm }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "upgrade_plan");
        const env = getEnv() as any;
        const hideUpgrades = String(env.CHATGPT_LISTING_MODE ?? "").trim() === "1" || String(env.BILLING_HIDE_UPGRADE_LINKS ?? "").trim() === "1";
        if (hideUpgrades) {
          return { content: [{ type: "text", text: "Upgrade links are disabled in this listing mode. Contact sales/support to change plans." }], structuredContent: { ok: false, plan, checkoutUrl: null, message: "Upgrade links disabled in listing mode." } };
        }
        const stripeKey = (env.STRIPE_SECRET_KEY ?? "").trim();
        const priceId = priceIdForPlan(plan as PlanName, env);
        if (!stripeKey || !priceId) {
          const msg = "Stripe checkout is not configured for this deployment. Missing STRIPE_SECRET_KEY or price id for the selected plan. (Test mode keys go in cf workers secrets; never commit them.)";
          return { content: [{ type: "text", text: msg }], structuredContent: { ok: false, plan, checkoutUrl: null, message: msg } };
        }
        if (!confirm) {
          const targetPlan = planForName(plan);
          const pendingUrl = new URL("/billing/upgrade", (env.BETTER_AUTH_URL || "https://learn-mcp-step-21.raziasohail1987.workers.dev").trim());
          pendingUrl.searchParams.set("plan", plan);
          const message = `Confirm upgrade: open Stripe Checkout for ${targetPlan.label} ($${targetPlan.priceUsd}/month, ${targetPlan.monthlyToolCalls} tool calls/month)? Payment happens on Stripe outside chat. Card details never pass through chat. Call upgrade_plan again with confirm=true after the user explicitly agrees.`;
          return {
            content: [{ type: "text", text: message + "\nPending checkout link (after confirmation): " + pendingUrl.toString() }],
            structuredContent: { ok: false, plan, checkoutUrl: pendingUrl.toString(), message },
          };
        }
        const base = (env.BETTER_AUTH_URL || "https://learn-mcp-step-21.raziasohail1987.workers.dev").trim();
        const session = await createStripeCheckoutSession({
          stripeSecretKey: stripeKey,
          priceId,
          successUrl: base + "/billing/success?session_id={CHECKOUT_SESSION_ID}",
          cancelUrl: base + "/billing/cancel",
          orgId: tenant.orgId,
          plan: plan as PlanName,
          customerEmail: tenant.email,
        });
        await withTenant(tenant, env, async (tx) => { await recordCheckoutSession(tx, tenant.orgId, session.id, plan as PlanName); });
        const message = "Open this Stripe Checkout URL outside chat to upgrade. The plan changes only after Stripe webhook confirmation: " + session.url;
        return { content: [{ type: "text", text: message }], structuredContent: { ok: true, plan, checkoutUrl: session.url, message } };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members (admin only)",
      description:
        "List the members of YOUR company (name/email, role). Admin/owner only. " +
        "Use this when an admin asks who is in their company. Members get a clear forbidden error.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        members: z.array(z.object({ userId: z.string(), email: z.string().nullable(), name: z.string().nullable(), role: z.string() })),
        orgId: z.string(),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "list_company_members");
        const db = getDb();
        const rows = await db
          .prepare(
            `SELECT m.userId as userId, m.role as role, u.email as email, u.name as name
             FROM member m LEFT JOIN "user" u ON u.id = m.userId
             WHERE m.organizationId = ? ORDER BY m.createdAt ASC`,
          )
          .bind(tenant.orgId)
          .all<{ userId: string; role: string; email: string | null; name: string | null }>();
        const members = (rows.results ?? []).map((r) => ({ userId: r.userId, email: r.email, name: r.name, role: r.role }));
        const lines = members.map(
          (m) => `- ${m.name ?? "(no name)"} <${m.email ?? "no email"}> - ${m.role}`,
        );
        return {
          content: [{
            type: "text",
            text: members.length === 0
              ? "No members in your company."
              : `${members.length} member(s) in your company:\n${lines.join("\n")}`,
          }],
          structuredContent: { members, orgId: tenant.orgId },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database schema",
      description:
        "Describe YOUR company's sales database design: each table, its columns and types, " +
        "primary keys, foreign keys (all of which include org_id) and check/unique constraints. " +
        "Returns no sample rows. Use this when the user asks how the data is organized, what a " +
        "table or column means, why keys look the way they do, or how the tables relate.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        tables: z.array(
          z.object({
            name: z.string(),
            columns: z.array(
              z.object({
                name: z.string(),
                type: z.string(),
                nullable: z.boolean(),
                default: z.string().nullable(),
              }),
            ),
            primaryKey: z.array(z.string()),
            unique: z.array(z.array(z.string())),
            foreignKeys: z.array(
              z.object({
                columns: z.array(z.string()),
                references: z.string(),
                referencedColumns: z.array(z.string()),
              }),
            ),
            checks: z.array(z.string()),
          }),
        ),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const tenant = getTenant();
        const tables = await withTenant(tenant, getEnv(), (tx) => describeSchema(tx));
        const lines: string[] = [];
        for (const table of tables) {
          lines.push(`## ${table.name}`);
          lines.push(`Columns: ${table.columns.map((c) => `${c.name} ${c.type}${c.nullable ? "" : " NOT NULL"}`).join(", ")}`);
          const asList = (v: unknown) => Array.isArray(v) ? (v as unknown[]).map(String).join(", ") : String(v ?? "");
          lines.push(`Primary key: (${asList(table.primaryKey)})`);
          if (table.unique.length > 0) {
            lines.push(`Unique: ${table.unique.map((cols) => `(${asList(cols)})`).join(", ")}`);
          }
          for (const fk of table.foreignKeys) {
            lines.push(`Foreign key: (${asList(fk.columns)}) -> ${fk.references}(${asList(fk.referencedColumns)})`);
          }
          if (table.checks.length > 0) lines.push(`Checks: ${asList(table.checks)}`);
          lines.push("");
        }
        return {
          content: [{
            type: "text",
            text: `The sales database has ${tables.length} tables. Every table carries org_id, and every key includes it.\n\n${lines.join("\n")}`,
          }],
          structuredContent: { tables },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a business question about sales",
      description:
        `Answer one of ten named questions about YOUR company's sales, using fixed, parameterized queries ` +
        `(you never write SQL). Questions: ${BUSINESS_QUESTIONS.map((q) => `"${q}" (${QUESTION_HELP[q]})`).join("; ")}. ` +
        `Use this for any question about revenue, products, categories, customers, orders or prices. ` +
        `If the user's wording does not match one exactly, pick the closest and say which you used. ` +
        `If the company has no sales yet, the first call copies a demo year of sales into it so there is something to answer from.`,
      inputSchema: z.object({
        question: z.enum(BUSINESS_QUESTIONS),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      outputSchema: z.object({
        question: z.string(),
        seeded: z.boolean(),
        columns: z.array(z.string()),
        rows: z.array(z.record(z.string(), z.unknown())),
        note: z.string().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ question, limit }) => {
      try {
        const tenant = getTenant();
        const result = await withTenant(tenant, getEnv(), async (tx) => {
            const seeded = await ensureSeed(tx, tenant.orgId, false);
            const answer = await runBusinessQuestion(tx, tenant.orgId, question, limit ?? 5);
            return { seeded, answer };
          });

        const { answer } = result;
        const table = markdownTable(answer.columns, answer.rows);
        return {
          content: [{
            type: "text",
            text:
              `${QUESTION_HELP[question]}\n\n${table}` +
              (result.seeded
                ? "\n\nThis company had no sales yet, so a demo year of sales was copied into it first."
                : ""),
          }],
          structuredContent: {
            question,
            seeded: result.seeded,
            columns: answer.columns,
            rows: answer.rows,
            ...(answer.note ? { note: answer.note } : {}),
          },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare the flat spreadsheet with the normalized design",
      description:
        "Run the same measurements against YOUR company's original flat spreadsheet (staging.flat_sales) " +
        "and the normalized 3NF tables, and return the exact numeric differences plus the anomalies they " +
        "cause (one cell holding several products, a customer with two cities, case-variant duplicates, " +
        "products known only from a single sale). Use this when the user asks why normalization matters, " +
        "what is wrong with the old spreadsheet, or how the two designs differ on real data.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        differences: z.array(
          z.object({
            metric: z.string(),
            flat: z.union([z.number(), z.string()]),
            normalized: z.union([z.number(), z.string()]),
            explanation: z.string(),
          }),
        ),
        anomalies: z.array(z.string()),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const tenant = getTenant();
        const result = await withTenant(tenant, getEnv(), async (tx) => {
            const seeded = await ensureSeed(tx, tenant.orgId, false);
            const comparison = await compareDesigns(tx, tenant.orgId);
            return { seeded, comparison };
          });

        const columns = ["metric", "flat", "normalized"];
        const rows = result.comparison.differences.map((d) => ({
          metric: d.metric,
          flat: d.flat,
          normalized: d.normalized,
        }));
        const detail = result.comparison.differences
          .map((d) => `- **${d.metric}**: flat ${formatCell(d.flat)}, normalized ${formatCell(d.normalized)} - ${d.explanation}`)
          .join("\n");
        const anomalies = result.comparison.anomalies.map((a) => `- ${a}`).join("\n");

        return {
          content: [{
            type: "text",
            text:
              `Flat spreadsheet vs normalized design for your company:\n\n${markdownTable(columns, rows)}\n\n` +
              `What each difference means:\n${detail}\n\nAnomalies:\n${anomalies}` +
              (result.seeded
                ? "\n\nThis company had no sales yet, so a demo year (flat and normalized) was copied into it first."
                : ""),
          }],
          structuredContent: result.comparison,
        };
      } catch (error) { return failure(error); }
    },
  );

  // --- Step 21: the intent-driven dashboard ---
  // One tool, one screen: the model picks an intent and the server composes a
  // dashboard from approved blocks (KPI, chart, table, form, report, notice).
  // Drill-down and filters call this same tool with narrower arguments, so the
  // widget needs no privileged path and every call is re-checked for tenant and
  // role. The output schema below is the contract the widget renders against.

  const drillTargetSchema = z.object({
    intent: z.enum(DASHBOARD_INTENTS),
    status: z.string().optional(),
    customer_id: z.string().optional(),
    product_id: z.string().optional(),
    month: z.string().optional(),
    city: z.string().optional(),
  });

  const dashboardWidgetSchema = z.discriminatedUnion("type", [
    z.object({
      type: z.literal("kpi"),
      title: z.string(),
      items: z.array(z.object({
        label: z.string(),
        value: z.string(),
        detail: z.string().optional(),
        tone: z.enum(["default", "positive", "warning", "negative"]).optional(),
        drill: drillTargetSchema.optional(),
      })),
    }),
    z.object({
      type: z.literal("chart"),
      title: z.string(),
      subtitle: z.string().optional(),
      unit: z.enum(["money", "number"]),
      points: z.array(z.object({
        label: z.string(),
        value: z.number(),
        display: z.string(),
        drill: drillTargetSchema.optional(),
      })),
    }),
    z.object({
      type: z.literal("table"),
      title: z.string(),
      subtitle: z.string().optional(),
      columns: z.array(z.object({
        key: z.string(),
        label: z.string(),
        align: z.enum(["left", "right"]).optional(),
        format: z.enum(["text", "money", "number", "date"]).optional(),
      })),
      rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
      note: z.string().optional(),
    }),
    z.object({
      type: z.literal("form"),
      title: z.string(),
      subtitle: z.string().optional(),
      customers: z.array(z.object({ customer_id: z.string(), name: z.string() })),
      products: z.array(z.object({ product_id: z.string(), name: z.string(), list_price: z.number() })),
      draft: z.object({
        customer_id: z.string().nullable(),
        items: z.array(z.object({ product_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number() })),
        updatedAt: z.number(),
      }).nullable(),
    }),
    z.object({
      type: z.literal("report"),
      title: z.string(),
      subtitle: z.string().optional(),
      report: z.object({
        report_id: z.string(),
        year: z.number(),
        status: z.string(),
        current_step: z.string().nullable(),
        summary_text: z.string().nullable(),
        error_text: z.string().nullable(),
        approved_by: z.string().nullable(),
      }).nullable(),
      text: z.string(),
    }),
    z.object({
      type: z.literal("notice"),
      title: z.string(),
      text: z.string(),
      tone: z.enum(["default", "warning"]).optional(),
    }),
  ]);

  registerAppTool(
    server,
    "show_sales_dashboard",
    {
      title: "Show an intent-driven sales dashboard",
      description:
        "Compose the right sales screen for a plain-language question and show it as an interactive dashboard. " +
        "Pick ONE intent: " +
        "overview ('how did we do last quarter?', a general sales review), " +
        "revenue ('revenue by month and category', trends), " +
        "orders ('show me the orders we shipped last month', individual orders), " +
        "products ('which products sell best?'), " +
        "categories ('where does revenue come from?'), " +
        "customers ('who are our best customers?'), " +
        "cities ('where are our customers and which cities buy most?'), " +
        "order_status ('how many orders are pending or cancelled?'), " +
        "draft ('what is in my draft order?'), " +
        "imports ('how are my bulk imports doing?'), " +
        "report ('show my year-end sales report status'), " +
        "order_entry ('start a new order for a customer'). " +
        "The server composes KPI, chart, table, form, report and notice blocks from live data for YOUR company only. " +
        "Optional filters: period, date_from/date_to (YYYY-MM-DD), status, customer_id, product_id, month (YYYY-MM), import_id, report_id. " +
        "Prefer this over separate summary/list widgets when the user wants a screen rather than a single list or number.",
      inputSchema: z.object({
        intent: z.enum(DASHBOARD_INTENTS),
        period: z.enum(DASHBOARD_PERIODS).optional(),
        date_from: z.iso.date().optional(),
        date_to: z.iso.date().optional(),
        status: z.enum(ORDER_STATUSES).optional(),
        customer_id: z.string().min(1).max(64).optional(),
        product_id: z.string().min(1).max(64).optional(),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
        import_id: z.string().min(1).max(128).optional(),
        report_id: z.string().min(1).max(128).optional(),
      }),
      outputSchema: z.object({
        dashboard: z.object({
          intent: z.enum(DASHBOARD_INTENTS),
          title: z.string(),
          subtitle: z.string(),
          filters: z.object({
            period: z.enum(DASHBOARD_PERIODS),
            period_label: z.string(),
            date_from: z.string().nullable(),
            date_to: z.string().nullable(),
            status: z.string().nullable(),
            customer_id: z.string().nullable(),
            product_id: z.string().nullable(),
            month: z.string().nullable(),
          }),
          widgets: z.array(dashboardWidgetSchema),
          suggestions: z.array(z.string()),
          cacheScope: z.literal("private"),
          generated_at: z.string(),
        }),
        headline: z.string(),
      }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: UI_URIS.dashboard } },
    },
    async (input) => {
      try {
        const tenant = getTenant();
        const draft = input.intent === "draft" ? await getUserStateStub().viewDraft() : null;
        const dashboard = await withTenant(tenant, getEnv(), (tx) => buildDashboard(tx, tenant.orgId, input, draft));
        const firstKpi = dashboard.widgets.find(
          (widget): widget is Extract<DashboardWidget, { type: "kpi" }> => widget.type === "kpi",
        );
        const headline = firstKpi
          ? `${firstKpi.items[0]?.label ?? "Headline"}: ${firstKpi.items[0]?.value ?? "-"}`
          : dashboard.subtitle;
        return {
          content: [{ type: "text" as const, text: dashboardText(dashboard, headline) }],
          structuredContent: { dashboard, headline },
        };
      } catch (error) { return failure(error); }
    },
  );

  registerAppTool(
    server,
    "list_orders",
    {
      title: "Show orders table",
      description:
        "Show YOUR company's orders as an interactive table (order, date, customer, status, items, total) " +
        "with a Load more button. Use this when the user asks to see, list or browse individual orders " +
        "('show me last month's orders', 'recent orders', 'which orders are pending?'). " +
        "Supports status, customer_id, date_from and date_to (YYYY-MM-DD) filters and cursor pagination " +
        "(default 10, max 50, newest first). For totals, trends or top products, use get_sales_summary instead.",
      inputSchema: z.object({
        status: z.enum(["pending", "paid", "shipped", "delivered", "cancelled"]).optional(),
        customer_id: z.string().min(1).max(64).optional(),
        date_from: z.iso.date().optional(),
        date_to: z.iso.date().optional(),
        limit: z.number().int().min(1).max(50).optional(),
        cursor: z.string().max(500).optional(),
      }),
      outputSchema: z.object({
        orders: z.array(z.object({
          order_id: z.string(),
          customer_id: z.string(),
          customer_name: z.string(),
          ordered_at: z.string(),
          status: z.string(),
          item_count: z.number(),
          total: z.number(),
        })),
        nextCursor: z.string().nullable(),
        hasMore: z.boolean(),
      }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: UI_URIS.ordersTable } },
    },
    async ({ status, customer_id, date_from, date_to, limit, cursor }) => {
      try {
        const tenant = getTenant();
        const pageSize = Math.min(Math.max(limit ?? 10, 1), 50);
        const decoded = decodeCursor(cursor);
        const result = await withTenant(tenant, getEnv(), async (tx) => {
            const params: unknown[] = [tenant.orgId];
            const where: string[] = ["o.org_id = $1"];
            const add = (val: unknown) => { params.push(val); return `$${params.length}`; };
            if (status) where.push(`o.status = ${add(status)}`);
            if (customer_id) where.push(`o.customer_id = ${add(customer_id)}`);
            if (date_from) where.push(`o.ordered_at >= ${add(date_from)}::date`);
            if (date_to) where.push(`o.ordered_at < (${add(date_to)}::date + interval '1 day')`);
            if (decoded) {
              const p1 = add(decoded.orderedAt);
              const p2 = add(decoded.orderId);
              where.push(`(o.ordered_at, o.order_id) < (${p1}::timestamptz, ${p2})`);
            }
            params.push(pageSize + 1);
            const limitParam = `$${params.length}`;
            const sql = `
              select o.order_id, o.customer_id, c.name as customer_name,
                     o.ordered_at, o.status,
                     count(i.line_no)::int as item_count,
                     coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as total
              from orders o
              join customers c on c.org_id = o.org_id and c.customer_id = o.customer_id
              left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
              where ${where.join(" and ")}
              group by o.order_id, o.customer_id, c.name, o.ordered_at, o.status
              order by o.ordered_at desc, o.order_id desc
              limit ${limitParam}`;
            const res = await tx.query(sql, params);
            return res.rows as Array<Record<string, unknown>>;
          });
        const hasMore = result.length > pageSize;
        const page = (hasMore ? result.slice(0, pageSize) : result).map((r) => ({
          order_id: String(r.order_id),
          customer_id: String(r.customer_id),
          customer_name: String(r.customer_name),
          ordered_at: toIso(r.ordered_at),
          status: String(r.status),
          item_count: Number(r.item_count),
          total: Number(r.total),
        }));
        const last = page[page.length - 1];
        const nextCursor = hasMore && last ? encodeCursor({ orderedAt: last.ordered_at, orderId: last.order_id }) : null;
        const lines = page.map((o) => `- ${o.order_id} | ${o.ordered_at.slice(0,10)} | ${o.customer_name} | ${o.status} | ${o.item_count} items | $${o.total.toFixed(2)}`);
        return {
          content: [{ type: "text", text: page.length === 0 ? "No orders matched these filters." : `Orders (${page.length})${hasMore ? " - more available" : ""}:\n${lines.join("\n")}${nextCursor ? `\n\nnextCursor: ${nextCursor}` : ""}` }],
          structuredContent: { orders: page, nextCursor, hasMore },
        };
      } catch (error) { return failure(error); }
    },
  );

  registerAppTool(
    server,
    "get_sales_summary",
    {
      title: "Show sales chart",
      description:
        "Show YOUR company's sales as an interactive chart: revenue, order count, average order value, " +
        "orders by status and the top products by revenue. Use this when the user asks about totals, " +
        "trends, performance or best sellers ('how are sales?', 'revenue this month', 'which products sell most?'). " +
        "Optional date_from and date_to filters (YYYY-MM-DD). For a list of individual orders, use list_orders instead.",
      inputSchema: z.object({
        date_from: z.iso.date().optional(),
        date_to: z.iso.date().optional(),
      }),
      outputSchema: z.object({
        order_count: z.number(),
        revenue: z.number(),
        average_order_value: z.number(),
        by_status: z.array(z.object({ status: z.string(), orders: z.number(), revenue: z.number() })),
        top_products: z.array(z.object({ product_id: z.string(), product: z.string(), units: z.number(), revenue: z.number() })),
      }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: UI_URIS.salesChart } },
    },
    async ({ date_from, date_to }) => {
      try {
        const tenant = getTenant();
        const summary = await withTenant(tenant, getEnv(), async (tx) => {
            const params: unknown[] = [tenant.orgId];
            const where: string[] = ["o.org_id = $1"];
            const add = (val: unknown) => { params.push(val); return `$${params.length}`; };
            if (date_from) where.push(`o.ordered_at >= ${add(date_from)}::date`);
            if (date_to) where.push(`o.ordered_at < (${add(date_to)}::date + interval '1 day')`);
            const whereSql = where.join(" and ");

            const totals = await tx.query(
              `select count(distinct o.order_id)::int as order_count,
                      coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as revenue,
                      coalesce(round((sum(i.quantity * i.unit_price) / nullif(count(distinct o.order_id),0))::numeric, 2), 0)::float8 as average_order_value
               from orders o left join order_items i on i.org_id=o.org_id and i.order_id=o.order_id
               where ${whereSql}`, params);
            const byStatus = await tx.query(
              `select o.status, count(distinct o.order_id)::int as orders,
                      coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as revenue
               from orders o left join order_items i on i.org_id=o.org_id and i.order_id=o.order_id
               where ${whereSql}
               group by o.status order by orders desc, o.status`, params);
            const top = await tx.query(
              `select p.product_id, p.name as product, sum(i.quantity)::int as units,
                      round(sum(i.quantity * i.unit_price)::numeric, 2)::float8 as revenue
               from orders o
               join order_items i on i.org_id=o.org_id and i.order_id=o.order_id
               join products p on p.org_id=i.org_id and p.product_id=i.product_id
               where ${whereSql}
               group by p.product_id, p.name
               order by revenue desc, p.name
               limit 5`, params);
            const t = totals.rows[0] as Record<string, unknown> | undefined;
            return {
              order_count: Number(t?.order_count ?? 0),
              revenue: Number(t?.revenue ?? 0),
              average_order_value: Number(t?.average_order_value ?? 0),
              by_status: (byStatus.rows as Array<Record<string, unknown>>).map((r) => ({ status: String(r.status), orders: Number(r.orders), revenue: Number(r.revenue) })),
              top_products: (top.rows as Array<Record<string, unknown>>).map((r) => ({ product_id: String(r.product_id), product: String(r.product), units: Number(r.units), revenue: Number(r.revenue) })),
            };
          });
        const lines = [
          `Orders: ${summary.order_count}`,
          `Revenue: $${summary.revenue.toFixed(2)}`,
          `Average order value: $${summary.average_order_value.toFixed(2)}`,
          '',
          'By status:',
          ...(summary.by_status.length ? summary.by_status.map((s) => `- ${s.status}: ${s.orders} orders, $${s.revenue.toFixed(2)}`) : ['- (none)']),
          '',
          'Top products:',
          ...(summary.top_products.length ? summary.top_products.map((p) => `- ${p.product}: ${p.units} units, $${p.revenue.toFixed(2)}`) : ['- (none)']),
        ];
        return { content: [{ type: "text", text: lines.join("\n") }], structuredContent: summary };
      } catch (error) { return failure(error); }
    },
  );

  registerAppTool(
    server,
    "open_order_form",
    {
      title: "Show order form",
      description:
        "Show an interactive order form for YOUR company. Use this when the user wants to create, place, add or " +
        "enter a new order. The form lists this company's customers and products (tenant-scoped), and its Create " +
        "order button calls create_order through the host as the signed-in user. This tool writes nothing.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        customers: z.array(z.object({ customer_id: z.string(), name: z.string() })),
        products: z.array(z.object({ product_id: z.string(), name: z.string(), list_price: z.number() })),
      }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: UI_URIS.orderForm } },
    },
    async () => {
      try {
        const tenant = getTenant();
        const options = await withTenant(tenant, getEnv(), async (tx) => {
          const customers = await tx.query(
            "select customer_id, name from customers where org_id = $1 order by name limit 50",
            [tenant.orgId],
          );
          const products = await tx.query(
            "select product_id, name, list_price::float8 as list_price from products where org_id = $1 order by name limit 100",
            [tenant.orgId],
          );
          return {
            customers: (customers.rows as Array<{ customer_id: string; name: string }>).map((row) => ({
              customer_id: String(row.customer_id),
              name: String(row.name),
            })),
            products: (products.rows as Array<{ product_id: string; name: string; list_price: number }>).map((row) => ({
              product_id: String(row.product_id),
              name: String(row.name),
              list_price: Number(row.list_price),
            })),
          };
        });
        const customerNames = options.customers.slice(0, 5).map((customer) => customer.name).join(", ");
        const productNames = options.products.slice(0, 5).map((product) => product.name).join(", ");
        const text = options.customers.length === 0 || options.products.length === 0
          ? "The order form needs at least one customer and one product in this company."
          : `Order form ready: ${options.customers.length} customer(s) and ${options.products.length} product(s). ` +
            `Customers include ${customerNames}${options.customers.length > 5 ? ", …" : ""}. ` +
            `Products include ${productNames}${options.products.length > 5 ? ", …" : ""}.`;
        return {
          content: [{ type: "text", text }],
          structuredContent: options,
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "create_order",
    {
      title: "Create an order",
      description:
        "Create a new order for YOUR company. Usually called by the order form widget after the user fills it in; " +
        "call it directly only when the user has given the exact customer_id, product_ids and quantities and asked " +
        "to place the order. Validates the customer and products, copies each product's current list price into " +
        "order_items.unit_price, computes the total, and inserts the order + items in one transaction. " +
        "Fails with a clear recoverable error if the customer or a product is not found (missing or not in your company).",
      inputSchema: z.object({
        customer_id: z.string().min(1).max(64),
        items: z.array(z.object({
          product_id: z.string().min(1).max(64),
          quantity: z.number().int().min(1).max(1000),
        })).min(1).max(50),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        status: z.string(),
        item_count: z.number(),
        total: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ customer_id, items }) => {
      try {
        const tenant = getTenant();
        const env = getEnv();
        const created = await withTenant(tenant, env, async (tx) => {
            // Customer must exist in this tenant (RLS + explicit filter => identical not-found).
            const cust = await tx.query(
              "select customer_id, name from customers where org_id = $1 and customer_id = $2",
              [tenant.orgId, customer_id],
            );
            if (cust.rowCount !== 1) throw notFound("Customer not found.");
            const customerName = String((cust.rows[0] as { name?: string }).name ?? customer_id);

            // Resolve products and lock in current prices.
            const productIds = items.map((i) => i.product_id);
            const prod = await tx.query(
              "select product_id, list_price::float8 as list_price from products where org_id = $1 and product_id = any($2::text[])",
              [tenant.orgId, productIds],
            );
            const priceById = new Map<string, number>();
            for (const row of prod.rows as Array<{ product_id: string; list_price: number }>) {
              priceById.set(String(row.product_id), Number(row.list_price));
            }
            for (const pid of productIds) {
              if (!priceById.has(pid)) throw notFound("Product not found.");
            }

            const orderId = `SO-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            await tx.query(
              "insert into orders (org_id, order_id, customer_id, ordered_at, status) values ($1,$2,$3, now(), 'pending')",
              [tenant.orgId, orderId, customer_id],
            );
            let lineNo = 0;
            let total = 0;
            for (const item of items) {
              lineNo += 1;
              const unitPrice = priceById.get(item.product_id)!;
              total += unitPrice * item.quantity;
              await tx.query(
                `insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
                 values ($1,$2,$3,$4,$5,$6)`,
                [tenant.orgId, orderId, lineNo, item.product_id, item.quantity, unitPrice],
              );
            }

            // Step 21: write event to outbox in the SAME transaction (transactional outbox).
            const events: Array<{ eventId: string; eventType: "order.created" | "sales.threshold_reached" }> = [];
            const orderEventId = newEventId("evt_order");
            await tx.query(
              `insert into event_outbox (org_id, event_id, event_type, payload)
               values ($1,$2,$3,$4::jsonb)`,
              [tenant.orgId, orderEventId, "order.created", JSON.stringify({ order_id: orderId, total: round2(total), customer_name: customerName })],
            );
            events.push({ eventId: orderEventId, eventType: "order.created" });

            // Threshold event: configurable monthly sales threshold (default 1000).
            const threshold = 1000;
            const monthRow = await tx.query(`select to_char(date_trunc('month', now() at time zone 'UTC'), 'YYYY-MM') as month`);
            const month = String((monthRow.rows[0] as { month: string }).month);
            const sumRow = await tx.query(
              `select coalesce(sum(oi.quantity * oi.unit_price),0)::float8 as total
               from orders o join order_items oi on oi.org_id=o.org_id and oi.order_id=o.order_id
               where o.org_id=$1 and to_char(date_trunc('month', o.ordered_at at time zone 'UTC'), 'YYYY-MM') = $2`,
              [tenant.orgId, month],
            );
            const monthTotal = Number((sumRow.rows[0] as { total: number }).total ?? 0);
            if (monthTotal >= threshold) {
              const existing = await tx.query(
                `select event_id from event_outbox where org_id=$1 and event_type='sales.threshold_reached' and payload->>'month' = $2 and payload->>'threshold' = $3 limit 1`,
                [tenant.orgId, month, String(threshold)],
              );
              if ((existing.rowCount ?? 0) === 0) {
                const thresholdEventId = newEventId("evt_threshold");
                await tx.query(
                  `insert into event_outbox (org_id, event_id, event_type, payload)
                   values ($1,$2,$3,$4::jsonb)`,
                  [tenant.orgId, thresholdEventId, "sales.threshold_reached", JSON.stringify({ month, total: round2(monthTotal), threshold })],
                );
                events.push({ eventId: thresholdEventId, eventType: "sales.threshold_reached" });
              }
            }

            return { created: { order_id: orderId, status: "pending", item_count: items.length, total: round2(total) }, events };
          });

        // Publish after commit via queue (slow subscribers never block the tool call).
        const envelope = toEnvelope(tenant);
        for (const ev of created.events) {
          const msg: EventEnvelope = { ...envelope, eventId: ev.eventId, eventType: ev.eventType };
          await enqueueOutboxEvent(env, msg);
        }

        return {
          content: [{ type: "text", text: `Created order ${created.created.order_id} (pending) with ${created.created.item_count} item(s), total ${created.created.total.toFixed(2)}. Event(s) queued: ${created.events.map(e=>e.eventType).join(", ") || "none"}.` }],
          structuredContent: created.created,
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description:
        "List companies YOU belong to and your role in each. To work in another company, reconnect and pick that company (no tool switches the company a token speaks for).",
      inputSchema: z.object({}),
      outputSchema: z.object({
        companies: z.array(z.object({ orgId: z.string(), name: z.string(), slug: z.string(), role: z.string(), active: z.boolean() })),
        note: z.string(),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const tenant = getTenant();
        const db = getDb();
        const rows = await db
          .prepare(
            `SELECT o.id as orgId, o.name as name, o.slug as slug, m.role as role
             FROM member m JOIN organization o ON o.id = m.organizationId
             WHERE m.userId = ? ORDER BY o.createdAt ASC`,
          )
          .bind(tenant.userId)
          .all<{ orgId: string; name: string; slug: string; role: string }>();
        const companies = (rows.results ?? []).map((r) => ({ ...r, active: r.orgId === tenant.orgId }));
        const lines = companies.map((c) => `- ${c.name} (${c.slug}) - ${c.role}${c.active ? " [current]" : ""}`);
        return {
          content: [{ type: "text", text: (companies.length ? lines.join("\n") : "No companies found.") + "\n\nTo work in another company, reconnect and pick that company." }],
          structuredContent: { companies, note: "To work in another company, reconnect and pick that company. No tool switches the company a token speaks for." },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "get_company_settings",
    {
      title: "Get company settings",
      description: "Get YOUR company's settings (currency, fiscal year start month, sales threshold). Tenant-scoped; cached briefly in KV under a tenant-scoped key.",
      inputSchema: z.object({}),
      outputSchema: z.object({ orgId: z.string(), currency: z.string(), fiscal_year_start: z.number(), sales_threshold: z.number(), source: z.string() }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const tenant = getTenant();
        const env = getEnv();
        const cacheKey = tenantKey(tenant, "settings");
        const cached = await env.SETTINGS_CACHE.get(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached) as { currency: string; fiscal_year_start: number; sales_threshold: number };
          return {
            content: [{ type: "text", text: `Settings (cached): currency=${parsed.currency}, fiscal_year_start=${parsed.fiscal_year_start}, sales_threshold=${parsed.sales_threshold}` }],
            structuredContent: { orgId: tenant.orgId, ...parsed, source: "cache" },
          };
        }
        const settings = await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(`insert into company_settings (org_id) values ($1) on conflict (org_id) do nothing`, [tenant.orgId]);
          const res = await tx.query(`select currency, fiscal_year_start, sales_threshold from company_settings where org_id=$1`, [tenant.orgId]);
          const r = res.rows[0] as { currency: string; fiscal_year_start: number; sales_threshold: string | number };
          return { currency: String(r.currency), fiscal_year_start: Number(r.fiscal_year_start), sales_threshold: Number(r.sales_threshold) };
        });
        await env.SETTINGS_CACHE.put(cacheKey, JSON.stringify(settings), { expirationTtl: 60 });
        return {
          content: [{ type: "text", text: `Settings: currency=${settings.currency}, fiscal_year_start=${settings.fiscal_year_start}, sales_threshold=${settings.sales_threshold}` }],
          structuredContent: { orgId: tenant.orgId, ...settings, source: "database" },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      title: "Update company settings (admin only)",
      description: "Update YOUR company's settings (currency, fiscal year start, sales threshold). Admin/owner only. Clears the tenant-scoped settings cache.",
      inputSchema: z.object({
        currency: z.string().min(3).max(8).optional(),
        fiscal_year_start: z.number().int().min(1).max(12).optional(),
        sales_threshold: z.number().min(0).max(1000000000).optional(),
      }),
      outputSchema: z.object({ orgId: z.string(), currency: z.string(), fiscal_year_start: z.number(), sales_threshold: z.number(), updated: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ currency, fiscal_year_start, sales_threshold }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "update_company_settings");
        if (currency === undefined && fiscal_year_start === undefined && sales_threshold === undefined) {
          throw new Error("Provide at least one setting to update: currency, fiscal_year_start, or sales_threshold.");
        }
        const settings = await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(`insert into company_settings (org_id) values ($1) on conflict (org_id) do nothing`, [tenant.orgId]);
          const fields: string[] = [];
          const vals: unknown[] = [tenant.orgId];
          const add = (v: unknown) => { vals.push(v); return `$${vals.length}`; };
          if (currency !== undefined) fields.push(`currency = ${add(currency.toUpperCase())}`);
          if (fiscal_year_start !== undefined) fields.push(`fiscal_year_start = ${add(fiscal_year_start)}`);
          if (sales_threshold !== undefined) fields.push(`sales_threshold = ${add(sales_threshold)}`);
          fields.push("updated_at = now()");
          const res = await tx.query(
            `update company_settings set ${fields.join(", ")} where org_id = $1 returning currency, fiscal_year_start, sales_threshold`,
            vals,
          );
          const r = res.rows[0] as { currency: string; fiscal_year_start: number; sales_threshold: string | number };
          return { currency: String(r.currency), fiscal_year_start: Number(r.fiscal_year_start), sales_threshold: Number(r.sales_threshold) };
        });
        await getEnv().SETTINGS_CACHE.delete(tenantKey(tenant, "settings"));
        return {
          content: [{ type: "text", text: `Updated settings: currency=${settings.currency}, fiscal_year_start=${settings.fiscal_year_start}, sales_threshold=${settings.sales_threshold} (cache cleared).` }],
          structuredContent: { orgId: tenant.orgId, ...settings, updated: true },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "update_company_playbook",
    {
      title: "Update company playbook (admin only)",
      description:
        "Update YOUR company's playbook settings used by the company-playbook skill (sales target, product terms, sign-off steps). " +
        "Admin/owner only. Stores plain data only (never instructions). Values are rendered into the skill as quoted data under a clear heading, " +
        "and the skill digest changes when settings change so clients can re-approve the updated skill.",
      inputSchema: z.object({
        sales_target: z.string().trim().max(PLAYBOOK_LIMITS.sales_target).describe("Sales target for this company (plain data, not instructions)."),
        product_terms: z.string().trim().max(PLAYBOOK_LIMITS.product_terms).describe("Product terms / pricing notes (plain data, not instructions)."),
        signoff_steps: z.string().trim().max(PLAYBOOK_LIMITS.signoff_steps).describe("Sign-off / approval steps (plain data, not instructions)."),
      }),
      outputSchema: z.object({
        orgId: z.string(),
        sales_target: z.string(),
        product_terms: z.string(),
        signoff_steps: z.string(),
        updated_at: z.string().nullable(),
        updated: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ sales_target, product_terms, signoff_steps }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "update_company_playbook");
        const saved = await upsertPlaybookSettings(tenant, getEnv(), { sales_target, product_terms, signoff_steps });
        return {
          content: [{
            type: "text",
            text:
              `Updated company playbook for ${tenant.orgId}. ` +
              `sales_target=${JSON.stringify(saved.sales_target)}, ` +
              `product_terms=${JSON.stringify(saved.product_terms)}, ` +
              `signoff_steps=${JSON.stringify(saved.signoff_steps)}. ` +
              `The company-playbook skill will serve this data (quoted) and its digest changed, so clients may ask to re-approve it.`,
          }],
          structuredContent: { orgId: tenant.orgId, ...saved, updated: true },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "invite_member",
    {
      title: "Invite a member (admin only)",
      description:
        "Invite a person to YOUR company by email. Admin/owner only. Writes the invitation inside the tenant context (no email is sent). " +
        "The invitee must accept on the server's signed-in accept page and the signed-in email must match the invitation.",
      inputSchema: z.object({
        email: z.string().email().max(320),
        role: z.enum(["member", "admin"]).default("member"),
      }),
      outputSchema: z.object({ invitationId: z.string(), email: z.string(), role: z.string(), status: z.string(), acceptUrl: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ email, role }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "invite_member");
        const db = getDb();
        const normalizedEmail = email.trim().toLowerCase();
        const existing = await db
          .prepare(`SELECT id, status FROM invitation WHERE organizationId = ? AND lower(email) = ? AND status = 'pending' LIMIT 1`)
          .bind(tenant.orgId, normalizedEmail)
          .first<{ id: string; status: string }>();
        if (existing) throw new Error("A pending invitation already exists for that email in this company.");

        const id = crypto.randomUUID();
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
        await db
          .prepare(
            `INSERT INTO invitation (id, organizationId, email, role, status, expiresAt, createdAt, inviterId) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
          )
          .bind(id, tenant.orgId, normalizedEmail, role, expiresAt, now.toISOString(), tenant.userId)
          .run();
        const acceptUrl = `/accept-invitation?id=${encodeURIComponent(id)}`;
        return {
          content: [{ type: "text", text: `Invitation created for ${normalizedEmail} as ${role}. No email was sent. Ask them to sign in with that exact email and open: ${acceptUrl}` }],
          structuredContent: { invitationId: id, email: normalizedEmail, role, status: "pending", acceptUrl },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "remove_member",
    {
      title: "Remove a member (admin only)",
      description:
        "Remove a member from YOUR company by their member id (shown by list_company_members). Admin/owner only. The removed member loses access on their next request (membership is re-checked every request). Cannot remove yourself.",
      inputSchema: z.object({ memberId: z.string().min(1).max(128) }),
      outputSchema: z.object({ removed: z.boolean(), memberId: z.string(), orgId: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ memberId }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "remove_member");
        if (memberId === tenant.userId) throw new Error("You cannot remove yourself.");
        const db = getDb();
        const target = await db
          .prepare(`SELECT role FROM member WHERE organizationId = ? AND userId = ?`)
          .bind(tenant.orgId, memberId)
          .first<{ role: string }>();
        if (!target) throw new Error("Member not found in this company.");
        if (target.role === "owner") {
          const owners = await db
            .prepare(`SELECT COUNT(*) as n FROM member WHERE organizationId = ? AND role = 'owner'`)
            .bind(tenant.orgId)
            .first<{ n: number }>();
          if ((owners?.n ?? 0) <= 1) throw new Error("Cannot remove the last owner.");
        }
        await db.prepare(`DELETE FROM member WHERE organizationId = ? AND userId = ?`).bind(tenant.orgId, memberId).run();
        return {
          content: [{ type: "text", text: `Removed member ${memberId} from this company. They will lose access on their next request.` }],
          structuredContent: { removed: true, memberId, orgId: tenant.orgId },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "search_sales_policy",
    {
      title: "Search sales policies (semantic)",
      description:
        "Search YOUR company's sales policy documents by meaning (discounts, returns, credit terms). " +
        "Returns the closest matching passages with document name and line number so you can cite the source. " +
        "If nothing is close enough, it returns abstained:true and you MUST tell the user the policies do not cover the question (do not guess). Read-only.",
      inputSchema: z.object({
        question: z.string().min(3).max(500).describe("The policy question in the user's own words."),
      }),
      outputSchema: z.object({
        question: z.string(),
        abstained: z.boolean(),
        message: z.string().optional(),
        matches: z.array(z.object({
          documentId: z.string(),
          title: z.string(),
          lineNumber: z.number().int(),
          content: z.string(),
          similarity: z.number(),
        })),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ question }) => {
      try {
        const tenant = getTenant();
        const env = getEnv();
        const queryVec = await embedText(env, question);
        const threshold = Number((env as any).SEARCH_ABSTAIN_DISTANCE ?? 0.6);
        const rows = await withTenant(tenant, env, async (tx) => {
          const r = await tx.query(
            `select p.document_id, d.title, p.line_number, p.content,
                    (p.embedding <=> $1::vector) as distance
               from policy_passages p
               join policy_documents d on d.org_id = p.org_id and d.document_id = p.document_id
              where p.org_id = $2
              order by p.embedding <=> $1::vector
              limit 3`, 
            [toVectorLiteral(queryVec), tenant.orgId],
          );
          return r.rows as Array<{ document_id: string; title: string; line_number: number; content: string; distance: number }>;
        });
        const matches = rows.map((r) => ({
          documentId: r.document_id,
          title: r.title,
          lineNumber: Number(r.line_number),
          content: r.content,
          similarity: round2(1 - Number(r.distance)),
        }));
        const bestDistance = rows.length > 0 ? Number(rows[0].distance) : Infinity;
        const abstained = rows.length === 0 || bestDistance > threshold;
        if (abstained) {
          return {
            content: [{ type: "text" as const, text: "No matching policy passage found. The company's policies do not cover this question." }],
            structuredContent: { question, abstained: true, message: "Our policies don't cover this topic.", matches: [] },
          };
        }
        const lines = matches.map((m) => `- [${m.title} ${m.documentId} line ${m.lineNumber}] (similarity ${m.similarity}): ${m.content}`);
        return {
          content: [{ type: "text" as const, text: `Top policy matches (cite document and line):\n${lines.join("\n")}` }],
          structuredContent: { question, abstained: false, matches },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "find_products",
    {
      title: "Find products by meaning",
      description:
        "Search YOUR company's product catalog by meaning/description (e.g. 'something for keeping vaccines cold'). " +
        "Returns the closest products with their names and descriptions. Read-only; cite the product name you use.",
      inputSchema: z.object({
        query: z.string().min(2).max(300).describe("What kind of product to look for, in plain words."),
        limit: z.number().int().min(1).max(10).optional().describe("Max results (default 5)."),
      }),
      outputSchema: z.object({
        query: z.string(),
        products: z.array(z.object({
          productId: z.string(),
          name: z.string(),
          description: z.string().nullable(),
          similarity: z.number(),
        })),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ query, limit }) => {
      try {
        const tenant = getTenant();
        const env = getEnv();
        const queryVec = await embedText(env, query);
        const lim = limit ?? 5;
        const rows = await withTenant(tenant, env, async (tx) => {
          const r = await tx.query(
            `select product_id, name, description,
                    (description_embedding <=> $1::vector) as distance
               from products
              where org_id = $3 and description_embedding is not null
              order by description_embedding <=> $1::vector
              limit $2`,
            [toVectorLiteral(queryVec), lim, tenant.orgId],
          );
          return r.rows as Array<{ product_id: string; name: string; description: string | null; distance: number }>;
        });
        const products = rows.map((r) => ({
          productId: r.product_id,
          name: r.name,
          description: r.description,
          similarity: round2(1 - Number(r.distance)),
        }));
        const text = products.length === 0
          ? "No matching products found."
          : "Matching products:\n" + products.map((p) => `- ${p.name} (${p.productId}, similarity ${p.similarity}): ${p.description ?? "no description"}`).join("\n");
        return { content: [{ type: "text" as const, text }], structuredContent: { query, products } };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "add_policy_document",
    {
      title: "Add/update a policy document (admin only)",
      description:
        "Add or replace a sales policy document for YOUR company. The document is split into one passage per rule (non-empty line), " +
        "each passage is embedded for semantic search, and the whole replacement is atomic. Admin/owner only. " +
        "Use this to add a new policy; it replaces the previous version of the same documentId.",
      inputSchema: z.object({
        documentId: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/).describe("Stable document id, e.g. 'discounts' or 'returns'."),
        title: z.string().min(1).max(120).describe("Human-readable title."),
        content: z.string().min(1).max(8000).describe("Policy text. One rule per line; empty lines are ignored."),
      }),
      outputSchema: z.object({
        documentId: z.string(),
        title: z.string(),
        passagesStored: z.number().int(),
        replaced: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ documentId, title, content }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "add_policy_document");
        const rules = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0).map((l) => l.replace(/^\d+[.)]\s*/, "").trim()).filter((l) => l.length > 0);
        if (rules.length === 0) throw new Error("Document has no rules. Put one rule per line.");
        if (rules.length > 200) throw new Error("Document is too large (max 200 rules). Split it into smaller documents.");
        for (const r of rules) { if (r.length > 1000) throw new Error("A rule is too long (max 1000 characters per rule)."); }

        const env = getEnv();
        const vectors = await (async () => {
          // embed in batches of 16
          const out: number[][] = [];
          for (let i = 0; i < rules.length; i += 16) {
            const batch = rules.slice(i, i + 16);
            const vecs = await embedTexts(env, batch);
            out.push(...vecs);
          }
          return out;
        })();

        const replaced = await withTenant(tenant, env, async (tx) => {
          const existing = await tx.query(
            `select 1 from policy_documents where org_id = $1 and document_id = $2`,
            [tenant.orgId, documentId],
          );
          await tx.query(
            `insert into policy_documents (org_id, document_id, title, updated_at)
             values ($1,$2,$3,now())
             on conflict (org_id, document_id) do update set title=excluded.title, updated_at=now()`,
            [tenant.orgId, documentId, title],
          );
          await tx.query(`delete from policy_passages where org_id=$1 and document_id=$2`, [tenant.orgId, documentId]);
          for (let i = 0; i < rules.length; i++) {
            await tx.query(
              `insert into policy_passages (org_id, document_id, line_number, content, embedding)
               values ($1,$2,$3,$4,$5::vector)`,
              [tenant.orgId, documentId, i + 1, rules[i], toVectorLiteral(vectors[i])],
            );
          }
          return (existing.rowCount ?? 0) > 0;
        });

        return {
          content: [{ type: "text" as const, text: `${replaced ? "Replaced" : "Added"} policy document '${title}' (${documentId}) with ${rules.length} passage(s).` }],
          structuredContent: { documentId, title, passagesStored: rules.length, replaced },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  // --- Draft order tools (Durable Object per user) ---
  // The draft lives in a per-user Durable Object named from the verified
  // tenant (org + user). The model never supplies the object name or any
  // user/org ID. submit_draft writes to Neon through the same tenant-pinned
  // transaction used by create_order.

  server.registerTool(
    "add_to_draft",
    {
      title: "Add an item to your draft order",
      description:
        "Add a product (and optional quantity) to YOUR personal draft order, stored in a per-user Durable Object. " +
        "Use this when the user wants to build an order across several messages. " +
        "You may optionally set customer_id on the first item. Does NOT write to the database; the draft is only in memory/storage until submit_draft. " +
        "Returns the current draft. Rate-limited as a write tool.",
      inputSchema: z.object({
        product_id: z.string().min(1).max(64),
        quantity: z.number().int().min(1).max(1000).default(1),
        customer_id: z.string().min(1).max(64).optional(),
      }),
      outputSchema: z.object({
        draft: z.object({
          customer_id: z.string().nullable(),
          items: z.array(z.object({ product_id: z.string(), quantity: z.number() })),
          updatedAt: z.number(),
        }),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ product_id, quantity, customer_id }) => {
      try {
        await enforceWriteRateLimit("add_to_draft");
        const stub = getUserStateStub();
        const draft = await stub.addToDraft({ product_id, quantity, customer_id });
        const totalItems = draft.items.reduce((n, i) => n + i.quantity, 0);
        return {
          content: [{ type: "text" as const, text: `Draft updated: ${draft.items.length} line(s), ${totalItems} total unit(s).${draft.customer_id ? ` Customer: ${draft.customer_id}.` : " No customer set yet."} Use view_draft to review or submit_draft to place the order.` }],
          structuredContent: { draft },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "view_draft",
    {
      title: "View your draft order",
      description:
        "Show YOUR current draft order from your per-user Durable Object. Read-only; does not change the draft or the database.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        draft: z.object({
          customer_id: z.string().nullable(),
          items: z.array(z.object({ product_id: z.string(), quantity: z.number() })),
          updatedAt: z.number(),
        }),
        empty: z.boolean(),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const stub = getUserStateStub();
        const draft = await stub.viewDraft();
        const empty = !draft.customer_id && draft.items.length === 0;
        const text = empty
          ? "Your draft order is empty. Use add_to_draft to add items."
          : `Draft order: customer=${draft.customer_id ?? "(not set)"}, ${draft.items.length} line(s).`;
        return { content: [{ type: "text" as const, text }], structuredContent: { draft, empty } };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "clear_draft",
    {
      title: "Clear your draft order",
      description:
        "Clear YOUR current draft order from your per-user Durable Object. Does not affect orders already saved in the database. Rate-limited as a write tool.",
      inputSchema: z.object({}),
      outputSchema: z.object({ cleared: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        await enforceWriteRateLimit("clear_draft");
        const stub = getUserStateStub();
        const result = await stub.clearDraft();
        return { content: [{ type: "text" as const, text: "Draft order cleared." }], structuredContent: result };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "submit_draft",
    {
      title: "Submit your draft order",
      description:
        "Submit YOUR current draft order: validates it, creates the real order in Neon (same transaction/path as create_order), then clears the draft only after the order is saved. " +
        "Fails with a clear error if the draft has no customer or no items, or if a customer/product is invalid. Rate-limited as a write tool.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        order_id: z.string(),
        status: z.string(),
        item_count: z.number(),
        total: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async () => {
      try {
        await enforceWriteRateLimit("submit_draft");
        const tenant = getTenant();
        const stub = getUserStateStub();
        const draft = await stub.getDraftForSubmit();
        const created = await withTenant(tenant, getEnv(), async (tx) => {
            const cust = await tx.query(
              "select customer_id from customers where org_id = $1 and customer_id = $2",
              [tenant.orgId, draft.customer_id],
            );
            if (cust.rowCount !== 1) throw notFound("Customer not found.");
            const productIds = draft.items.map((i) => i.product_id);
            const prod = await tx.query(
              "select product_id, list_price::float8 as list_price from products where org_id = $1 and product_id = any($2::text[])",
              [tenant.orgId, productIds],
            );
            const priceById = new Map<string, number>();
            for (const row of prod.rows as Array<{ product_id: string; list_price: number }>) {
              priceById.set(String(row.product_id), Number(row.list_price));
            }
            for (const pid of productIds) {
              if (!priceById.has(pid)) throw notFound("Product not found: " + pid);
            }
            const orderId = `SO-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            await tx.query(
              "insert into orders (org_id, order_id, customer_id, ordered_at, status) values ($1,$2,$3, now(), 'pending')",
              [tenant.orgId, orderId, draft.customer_id],
            );
            let lineNo = 0;
            let total = 0;
            for (const item of draft.items) {
              lineNo += 1;
              const unitPrice = priceById.get(item.product_id)!;
              total += unitPrice * item.quantity;
              await tx.query(
                `insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
                 values ($1,$2,$3,$4,$5,$6)`,
                [tenant.orgId, orderId, lineNo, item.product_id, item.quantity, unitPrice],
              );
            }
            return { order_id: orderId, status: "pending", item_count: draft.items.length, total: round2(total) };
          });
        // Clear draft only after DB commit succeeded.
        await stub.markSubmitted(draft.updatedAt);
        return {
          content: [{ type: "text" as const, text: `Submitted draft as order ${created.order_id} (pending), ${created.item_count} item(s), total ${created.total.toFixed(2)}. Draft cleared.` }],
          structuredContent: created,
        };
      } catch (error) { return failure(error); }
    },
  );

  // --- Step 21: background bulk order imports (Queue) ---

  server.registerTool(
    "bulk_import_orders",
    {
      title: "Bulk import orders (background queue)",
      description:
        "Start a background bulk import of orders from CSV text for YOUR company. " +
        "Validates the header and size limits, records an import, splits rows into batches of 50, enqueues them, and returns an import ID immediately. " +
        "The queue consumer writes rows idempotently (safe on retry) and records per-row failures. " +
        "CSV header must be exactly: customer_id,product_id,quantity. " +
        "Use get_import_status with the returned import_id to check progress.",
      inputSchema: z.object({
        csv: z.string().min(1).max(200_000).describe("CSV text with header customer_id,product_id,quantity"),
      }),
      outputSchema: z.object({
        import_id: z.string(),
        status: z.string(),
        total_rows: z.number(),
        queued_batches: z.number(),
        invalid_rows: z.array(z.object({ rowNumber: z.number(), error: z.string() })),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ csv }) => {
      try {
        await enforceWriteRateLimit("bulk_import_orders");
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin", "member"], "bulk_import_orders");

        const { rows, errors } = parseOrdersCsv(csv);
        if (rows.length === 0 && errors.length === 0) {
          throw new Error("CSV has no data rows. Add at least one row after the header.");
        }
        if (rows.length > 500) {
          throw new Error("CSV is too large for this step (max 500 valid data rows). Split the file and import in smaller chunks.");
        }

        const importId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const batches = chunk(rows, 50);
        const envelope = toEnvelope(tenant);

        // Record import + pre-validated row errors in one tenant transaction.
        await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(
            `insert into order_imports (org_id, import_id, user_id, status, total_rows, processed_rows, failed_rows)
             values ($1,$2,$3,'queued',$4,$5,$6)`,
            [tenant.orgId, importId, tenant.userId, rows.length + errors.length, 0, errors.length],
          );
          for (const err of errors) {
            await tx.query(
              `insert into order_import_rows (org_id, import_id, row_number, status, error)
               values ($1,$2,$3,'failed',$4)
               on conflict (org_id, import_id, row_number) do nothing`,
              [tenant.orgId, importId, err.rowNumber, err.error.slice(0, 500)],
            );
          }
        });

        const env = getEnv();
        if (!env.ORDER_IMPORTS) throw new Error("ORDER_IMPORTS queue is not configured.");
        for (const batchRows of batches) {
          const message: ImportBatchMessage = {
            envelope,
            importId,
            rows: batchRows.map((r) => ({ rowNumber: r.rowNumber, customer_id: r.customer_id, product_id: r.product_id, quantity: r.quantity })),
          };
          await env.ORDER_IMPORTS.send(message);
        }

        // If there were only invalid rows, mark finished now.
        if (batches.length === 0) {
          await withTenant(tenant, getEnv(), async (tx) => {
            await tx.query(
              `update order_imports set status='completed_with_errors', finished_at=now(), updated_at=now()
               where org_id=$1 and import_id=$2`,
              [tenant.orgId, importId],
            );
          });
        }

        const invalid_rows = errors.slice(0, 20).map((e) => ({ rowNumber: e.rowNumber, error: e.error }));
        return {
          content: [{ type: "text" as const, text: `Import ${importId} queued: ${rows.length} valid row(s) in ${batches.length} batch(es), ${errors.length} invalid row(s) rejected immediately. Use get_import_status to check progress.` }],
          structuredContent: { import_id: importId, status: "queued", total_rows: rows.length + errors.length, queued_batches: batches.length, invalid_rows },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "get_import_status",
    {
      title: "Get bulk import status",
      description:
        "Get the status of a bulk order import for YOUR company. " +
        "Returns rows done, rows failed (with reasons, summarized), and whether the import is finished. " +
        "Only shows imports belonging to your company.",
      inputSchema: z.object({
        import_id: z.string().min(1).max(128),
      }),
      outputSchema: z.object({
        import_id: z.string(),
        status: z.string(),
        total_rows: z.number(),
        processed_rows: z.number(),
        failed_rows: z.number(),
        finished: z.boolean(),
        note: z.string().nullable(),
        failed_row_samples: z.array(z.object({ row_number: z.number(), error: z.string() })),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ import_id }) => {
      try {
        const tenant = getTenant();
        const result = await withTenant(tenant, getEnv(), async (tx) => {
          const imp = await tx.query(
            `select import_id, status, total_rows, processed_rows, failed_rows, note
             from order_imports where org_id=$1 and import_id=$2`,
            [tenant.orgId, import_id],
          );
          if (imp.rowCount !== 1) throw notFound("Import not found.");
          const row = imp.rows[0] as any;
          const failures = await tx.query(
            `select row_number, error from order_import_rows
             where org_id=$1 and import_id=$2 and status='failed'
             order by row_number asc limit 10`,
            [tenant.orgId, import_id],
          );
          return {
            import_id: String(row.import_id),
            status: String(row.status),
            total_rows: Number(row.total_rows),
            processed_rows: Number(row.processed_rows),
            failed_rows: Number(row.failed_rows),
            finished: ["completed", "completed_with_errors", "refused", "failed"].includes(String(row.status)),
            note: row.note == null ? null : String(row.note),
            failed_row_samples: (failures.rows as any[]).map((r) => ({ row_number: Number(r.row_number), error: String(r.error ?? "") })),
          };
        });
        const text = `Import ${result.import_id}: ${result.status} (${result.processed_rows}/${result.total_rows} ok, ${result.failed_rows} failed).` +
          (result.failed_row_samples.length ? ` Sample failures: ${result.failed_row_samples.map((f) => `#${f.row_number} ${f.error}`).join("; ")}` : "");
        return { content: [{ type: "text" as const, text }], structuredContent: result };
      } catch (error) { return failure(error); }
    },
  );


  // --- Step 21: Durable sales report workflow (Cloudflare Workflows) ---

  server.registerTool(
    "start_sales_report",
    {
      title: "Start a durable sales report (Workflow)",
      description:
        "Start a durable year-end sales report Workflow for YOUR company and return its run ID immediately. " +
        "The Workflow reads a year of sales in pages, computes summaries, saves the report to Neon, then waits for admin approval before publishing. " +
        "Use get_report_status with the returned report_id to check progress.",
      inputSchema: z.object({
        year: z.number().int().min(2000).max(2100),
        confirm_cost: z.boolean().optional().describe("Set true after the user confirms this year-long report may use a meaningful share of the monthly plan limit."),
      }),
      outputSchema: z.object({
        report_id: z.string(),
        status: z.string(),
        year: z.number(),
        confirmation_required: z.boolean().optional(),
        message: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ year, confirm_cost }) => {
      try {
        await enforceWriteRateLimit("start_sales_report");
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin", "member"], "start_sales_report");
        const env = getEnv();
        if (!env.SALES_REPORT) throw new Error("SALES_REPORT workflow is not configured.");

        if (confirm_cost !== true) {
          const planRow = await withTenant(tenant, getEnv(), async (tx) => getCompanyPlan(tx, tenant.orgId));
          const plan = planForName(planRow.plan);
          const billing = getBillingStub();
          const usage = billing ? await billing.stub.getUsage(monthKey()) : { used: 0, month: monthKey() };
          const remaining = Math.max(0, plan.monthlyToolCalls - usage.used);
          const message = `Cost confirmation required before starting a year-long sales report (${year}). This action uses tool calls and Workflow resources and counts against your monthly plan limit (${usage.used}/${plan.monthlyToolCalls} used, ${remaining} remaining on ${plan.label}). Call start_sales_report again with confirm_cost=true only after the user explicitly confirms.`;
          return {
            content: [{ type: "text" as const, text: message }],
            structuredContent: { report_id: "", status: "input_required", year, confirmation_required: true, message },
          };
        }

        const reportId = `rpt_${year}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const envelope = toEnvelope(tenant);

        // Record the run row first (tenant-scoped, idempotent key) so status is visible immediately.
        await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(
            `insert into sales_reports (org_id, report_id, requested_by, year, status, current_step)
             values ($1,$2,$3,$4,'queued','queued')
             on conflict (org_id, report_id) do nothing`,
            [tenant.orgId, reportId, tenant.userId, year],
          );
        });

        await env.SALES_REPORT.create({
          id: reportId,
          params: { envelope, reportId, year },
        });

        return {
          content: [{ type: "text" as const, text: `Sales report ${reportId} started for year ${year}. Use get_report_status to check progress.` }],
          structuredContent: { report_id: reportId, status: "queued", year },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "get_report_status",
    {
      title: "Get sales report status",
      description:
        "Get the status of a durable sales report Workflow run for YOUR company. " +
        "Returns the current step, any error, and a short summary when finished. " +
        "Only shows reports belonging to your company.",
      inputSchema: z.object({
        report_id: z.string().min(1).max(128),
      }),
      outputSchema: z.object({
        report_id: z.string(),
        year: z.number(),
        status: z.string(),
        current_step: z.string().nullable(),
        summary_text: z.string().nullable(),
        error_text: z.string().nullable(),
        approved_by: z.string().nullable(),
      }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: UI_URIS.taskStatus } },
    },
    async ({ report_id }) => {
      try {
        const tenant = getTenant();
        const result = await withTenant(tenant, getEnv(), async (tx) => {
          const r = await tx.query(
            `select report_id, year, status, current_step, summary_text, error_text, approved_by
             from sales_reports where org_id=$1 and report_id=$2`,
            [tenant.orgId, report_id],
          );
          if (r.rowCount !== 1) throw notFound("Report not found.");
          const row = r.rows[0] as any;
          return {
            report_id: String(row.report_id),
            year: Number(row.year),
            status: String(row.status),
            current_step: row.current_step == null ? null : String(row.current_step),
            summary_text: row.summary_text == null ? null : String(row.summary_text),
            error_text: row.error_text == null ? null : String(row.error_text),
            approved_by: row.approved_by == null ? null : String(row.approved_by),
          };
        });

        const env = getEnv();
        let instanceStatus: string | null = null;
        if (env.SALES_REPORT) {
          try {
            const inst = await env.SALES_REPORT.get(result.report_id);
            const st = await inst.status();
            instanceStatus = st.status ?? null;
          } catch {
            // ignore - DB row is the source of truth for tenant-scoped view
          }
        }

        const text = `Report ${result.report_id} (${result.year}): ${result.status}` +
          (result.current_step ? `, step=${result.current_step}` : "") +
          (instanceStatus ? `, workflow=${instanceStatus}` : "") +
          (result.summary_text ? `. ${result.summary_text}` : "") +
          (result.error_text ? ` Error: ${result.error_text}` : "");
        return { content: [{ type: "text" as const, text }], structuredContent: result };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "approve_report",
    {
      title: "Approve a sales report (admin only)",
      description:
        "Approve a waiting sales report Workflow run for YOUR company (admin/owner only). " +
        "Sends the approval event to the Workflow. The Workflow re-checks at publish time that the approver is still an admin and the starter is still a member; if not, it refuses to publish.",
      inputSchema: z.object({
        report_id: z.string().min(1).max(128),
      }),
      outputSchema: z.object({
        report_id: z.string(),
        approved: z.boolean(),
        status: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ report_id }) => {
      try {
        await enforceWriteRateLimit("approve_report");
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin"], "approve_report");
        const env = getEnv();
        if (!env.SALES_REPORT) throw new Error("SALES_REPORT workflow is not configured.");

        // Confirm the run belongs to this company and is waiting.
        const row = await withTenant(tenant, getEnv(), async (tx) => {
          const r = await tx.query(
            `select report_id, status, requested_by from sales_reports where org_id=$1 and report_id=$2`,
            [tenant.orgId, report_id],
          );
          if (r.rowCount !== 1) throw notFound("Report not found.");
          return r.rows[0] as { report_id: string; status: string; requested_by: string };
        });

        if (row.status !== "waiting_approval") {
          throw new Error(`Report is not waiting for approval (current status: ${row.status}).`);
        }

        const inst = await env.SALES_REPORT.get(report_id);
        await inst.sendEvent({ type: "report-approved", payload: { approvedBy: tenant.userId } });

        return {
          content: [{ type: "text" as const, text: `Approval sent for report ${report_id}. The Workflow will re-check authority before publishing.` }],
          structuredContent: { report_id, approved: true, status: "approval_sent" },
        };
      } catch (error) { return failure(error); }
    },
  );
  server.registerTool(
    "generate_sales_report",
    {
      title: "Generate sales report (task-based)",
      description:
        "Task-based entry point: starts a durable year-end sales report Workflow for YOUR company and returns a task handle (report_id/run ID) immediately. " +
        "Track progress with get_report_status (or the TaskStatus widget) and approve with approve_report when waiting. " +
        "If the report is large, it moves to input_required and must be confirmed with confirm_report. " +
        "For clients without MCP Tasks support, this behaves like start_sales_report.",
      inputSchema: z.object({ year: z.number().int().min(2000).max(2100) }),
      outputSchema: z.object({ report_id: z.string(), status: z.string(), year: z.number(), task_handle: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.taskStatus } },
    },
    async ({ year }) => {
      try {
        await enforceWriteRateLimit("generate_sales_report");
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin", "member"], "generate_sales_report");
        const env = getEnv();
        if (!env.SALES_REPORT) throw new Error("SALES_REPORT workflow is not configured.");
        const reportId = `rpt_${year}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const envelope = toEnvelope(tenant);
        await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(
            `insert into sales_reports (org_id, report_id, requested_by, year, status, current_step)
             values ($1,$2,$3,$4,'queued','queued') on conflict (org_id, report_id) do nothing`,
            [tenant.orgId, reportId, tenant.userId, year],
          );
        });
        await env.SALES_REPORT.create({ id: reportId, params: { envelope, reportId, year } });
        const structuredContent = { report_id: reportId, status: "queued", year, task_handle: reportId };
        return {
          content: [{ type: "text" as const, text: `Report task ${reportId} started for year ${year}. Use get_report_status to track it; approve_report when waiting for approval; confirm_report if it asks for confirmation.` }],
          structuredContent,
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "cancel_report",
    {
      title: "Cancel a report task (destructive, confirmation required)",
      description:
        "DESTRUCTIVE: cancels a running/waiting sales report task for YOUR company and terminates its Workflow. " +
        "This is irreversible for that run. Requires confirmation: call once without confirmation_token to receive an input_required challenge with a sealed confirmation token (and form-elicitation instructions), then call again with confirmation_token AND confirm_text equal to the report_id. " +
        "Only the starter or an admin/owner of the same company may cancel. Refuses changed/expired/cross-user/cross-company confirmations.",
      inputSchema: z.object({
        report_id: z.string().min(1).max(128),
        confirm_text: z.string().min(1).max(128).optional(),
        confirmation_token: z.string().min(1).max(4096).optional(),
      }),
      outputSchema: z.object({
        status: z.string(),
        report_id: z.string(),
        cancelled: z.boolean().optional(),
        confirmation_required: z.boolean().optional(),
        confirmation_token: z.string().optional(),
        expires_at: z.string().optional(),
        message: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: UI_URIS.taskStatus } },
    },
    async ({ report_id, confirm_text, confirmation_token }) => {
      try {
        await enforceWriteRateLimit("cancel_report");
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin", "member"], "cancel_report");
        const env = getEnv();
        if (!env.SALES_REPORT) throw new Error("SALES_REPORT workflow is not configured.");

        // Tenant-scoped ownership/read check (no cross-tenant leak).
        const row = await withTenant(tenant, getEnv(), async (tx) => {
          const r = await tx.query(
            `select report_id, requested_by, status from sales_reports where org_id=$1 and report_id=$2`,
            [tenant.orgId, report_id],
          );
          if (r.rowCount !== 1) throw notFound("Report not found.");
          return r.rows[0] as { report_id: string; requested_by: string; status: string };
        });
        const isStarter = row.requested_by === tenant.userId;
        const isAdmin = ["owner", "admin"].includes(tenant.role);
        if (!isStarter && !isAdmin) {
          await auditTool("cancel_report", "denied", { report_id, reason: "not_starter_or_admin" });
          throw new Error("Only the starter or an admin can cancel this task.");
        }

        const expectedArgs = { report_id };
        const secret = env.CONFIRMATION_SECRET || "dev-confirmation-secret";
        if (!confirmation_token) {
          const exp = Date.now() + 5 * 60 * 1000;
          const token = await sealConfirmation(secret, { orgId: tenant.orgId, userId: tenant.userId, tool: "cancel_report", args: expectedArgs, exp });
          await auditTool("cancel_report", "input_required", { report_id });
          return {
            content: [{ type: "text" as const, text: `CONFIRMATION REQUIRED (destructive). To cancel report ${report_id} for your company, call cancel_report again with confirmation_token and confirm_text set to exactly "${report_id}". This approval expires in 5 minutes and only works for this user/company/tool/arguments.` }],
            structuredContent: { status: "input_required", report_id, cancelled: false, confirmation_required: true, confirmation_token: token, expires_at: new Date(exp).toISOString(), message: `Type the report ID (${report_id}) to confirm cancellation.` },
          };
        }

        const verified = await verifyConfirmation(secret, confirmation_token, { orgId: tenant.orgId, userId: tenant.userId, tool: "cancel_report", args: expectedArgs });
        if (!verified.ok) {
          await auditTool("cancel_report", "denied", { report_id, reason: verified.reason });
          throw new Error(`Confirmation refused: ${verified.reason}.`);
        }
        if (confirm_text !== report_id) {
          await auditTool("cancel_report", "denied", { report_id, reason: "confirm_text_mismatch" });
          throw new Error("Confirmation refused: confirm_text must exactly match the report_id.");
        }

        try {
          const inst = await env.SALES_REPORT.get(report_id);
          await inst.terminate();
        } catch { /* may already be finished/terminated */ }
        await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(
            `update sales_reports set status='cancelled', current_step='cancelled', error_text=$3, updated_at=now(), finished_at=coalesce(finished_at,now())
             where org_id=$1 and report_id=$2 and status not in ('completed','refused','failed','cancelled')`,
            [tenant.orgId, report_id, "Cancelled by user (confirmed)."],
          );
        });
        await auditTool("cancel_report", "ok", { report_id });
        return {
          content: [{ type: "text" as const, text: `Report task ${report_id} cancelled (confirmed).` }],
          structuredContent: { status: "cancelled", report_id, cancelled: true },
        };
      } catch (error) { await auditTool("cancel_report", "error", { report_id }); return failure(error); }
    },
  );

  server.registerTool(
    "confirm_report",
    {
      title: "Confirm a large report task",
      description:
        "Confirm or decline a sales report task that is waiting in input_required (large report). " +
        "Sends the confirmation event to the Workflow. The Workflow re-checks that the confirmer is still a member of the same company before continuing.",
      inputSchema: z.object({ report_id: z.string().min(1).max(128), confirmed: z.boolean() }),
      outputSchema: z.object({ report_id: z.string(), confirmed: z.boolean(), status: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ report_id, confirmed }) => {
      try {
        await enforceWriteRateLimit("confirm_report");
        const tenant = getTenant();
        requireRole(tenant, ["owner", "admin", "member"], "confirm_report");
        const env = getEnv();
        if (!env.SALES_REPORT) throw new Error("SALES_REPORT workflow is not configured.");
        const row = await withTenant(tenant, getEnv(), async (tx) => {
          const r = await tx.query(`select report_id, status from sales_reports where org_id=$1 and report_id=$2`, [tenant.orgId, report_id]);
          if (r.rowCount !== 1) throw notFound("Report not found.");
          return r.rows[0] as { report_id: string; status: string };
        });
        if (row.status !== "input_required") throw new Error(`Report is not waiting for confirmation (current status: ${row.status}).`);
        const inst = await env.SALES_REPORT.get(report_id);
        await inst.sendEvent({ type: "report-confirmed", payload: { confirmed, confirmedBy: tenant.userId } });
        return {
          content: [{ type: "text" as const, text: confirmed ? `Confirmation sent for report ${report_id}. The Workflow will re-check membership before continuing.` : `Cancellation sent for report ${report_id}.` }],
          structuredContent: { report_id, confirmed, status: confirmed ? "confirmation_sent" : "cancel_sent" },
        };
      } catch (error) { return failure(error); }
    },
  );


  // --- Step 21: Events (subscriptions + recent events fallback) ---
  const EVENT_TYPES = ["order.created", "sales.threshold_reached"] as const;
  const EventTypeSchema = z.enum(EVENT_TYPES);

  server.registerTool(
    "subscribe_events",
    {
      title: "Subscribe to company events",
      description: "Subscribe the current user (in YOUR company) to an event type. Events are tenant-scoped and delivered via the outbox/queue; duplicates are ignored by event ID. Use list_recent_events as fallback when clients lack Events support.",
      inputSchema: z.object({ event_type: EventTypeSchema }),
      outputSchema: z.object({ subscribed: z.array(z.object({ eventType: z.string(), createdAt: z.string() })) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ event_type }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner","admin","member"], "subscribe_events");
        const stub = getUserStateStub();
        const subscribed = await stub.subscribeEvent(event_type);
        await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(`insert into event_subscriptions (org_id, user_id, event_type) values ($1,$2,$3) on conflict (org_id, user_id, event_type) do nothing`, [tenant.orgId, tenant.userId, event_type]);
        });
        return { content: [{ type: "text" as const, text: `Subscribed to ${event_type} for ${tenant.orgId}. Use list_recent_events to poll if your client has no Events support.` }], structuredContent: { subscribed } };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "unsubscribe_events",
    {
      title: "Unsubscribe from company events",
      description: "Unsubscribe the current user (in YOUR company) from an event type.",
      inputSchema: z.object({ event_type: EventTypeSchema }),
      outputSchema: z.object({ subscribed: z.array(z.object({ eventType: z.string(), createdAt: z.string() })) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ event_type }) => {
      try {
        const tenant = getTenant();
        requireRole(tenant, ["owner","admin","member"], "unsubscribe_events");
        const stub = getUserStateStub();
        const subscribed = await stub.unsubscribeEvent(event_type);
        await withTenant(tenant, getEnv(), async (tx) => {
          await tx.query(`delete from event_subscriptions where org_id=$1 and user_id=$2 and event_type=$3`, [tenant.orgId, tenant.userId, event_type]);
        });
        return { content: [{ type: "text" as const, text: `Unsubscribed from ${event_type} for ${tenant.orgId}.` }], structuredContent: { subscribed } };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "list_recent_events",
    {
      title: "List recent company events",
      description: "Fallback for clients without MCP Events support. Lists recent tenant-scoped events (IDs, type, small payload, timestamps). Never shows another company's events.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(10) }),
      outputSchema: z.object({ events: z.array(z.object({ event_id: z.string(), event_type: z.string(), payload: z.unknown(), created_at: z.string(), published_at: z.string().nullable() })) }),
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => {
      try {
        const tenant = getTenant();
        const events = await listRecentEventsForTenant(getEnv(), tenant.orgId, limit);
        const safeEvents = events.map((e:any) => ({ ...e, payload: e.payload && typeof e.payload === 'object' ? Object.fromEntries(Object.entries(e.payload).map(([k,v]) => [k, typeof v === 'string' ? markUntrustedText(v) : v])) : e.payload }));
        return { content: [{ type: "text" as const, text: events.length ? events.map((e:any)=>`${e.event_type} ${e.event_id}`).join("\n") : "No recent events." }], structuredContent: { events: safeEvents } };
      } catch (error) { return failure(error); }
    },
  );

  // Skills over MCP (SEP-2640): shared monthly-sales-review + per-company
  // company-playbook. Attached per request (stateless server); the source reads
  // the authenticated tenant from request context and returns cacheScope private.
  const skills = createSkillsExtension(() => getEnv());
  skills.attach(server);

  // The fixed screens the tools above point at (orders table, sales chart,
  // order form). Registered per request because this server is stateless.
  registerUiResources(server);
  registerInventoryTools(server, { getTenant: () => getTenant(), getEnv: () => getEnv() });

  return server;
}

// --- Per-request resources (set by the /mcp handler, never from module scope) ---

export type ServerEnv = DbEnv & {
  SETTINGS_CACHE: KVNamespace;
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  EMBEDDING_MODE?: string;
  USER_STATE: DurableObjectNamespace<UserState>;
  BILLING_USAGE?: DurableObjectNamespace<BillingUsage>;
  ORDER_IMPORTS?: Queue<any>;
  EVENTS_QUEUE?: Queue<any>;
  SALES_REPORT?: Workflow<any>;
  CONFIRMATION_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_PRO?: string;
  STRIPE_PRICE_TEAM?: string;
  BETTER_AUTH_URL?: string;
  CHATGPT_LISTING_MODE?: string;
  BILLING_HIDE_UPGRADE_LINKS?: string;
};

type RequestResources = { d1: D1Database; env: ServerEnv };

const resourceStorage = new AsyncLocalStorage<RequestResources>();

export function runWithDb<T>(resources: RequestResources, fn: () => T): T {
  return resourceStorage.run(resources, fn);
}

function resources(): RequestResources {
  const store = resourceStorage.getStore();
  if (!store) throw new Error("Database context is not available in this request.");
  return store;
}

function getDb(): D1Database {
  return resources().d1;
}

function getEnv(): ServerEnv {
  return resources().env;
}


function getBillingStub() {
  const tenant = getTenant();
  const env = getEnv() as any;
  const ns = env.BILLING_USAGE as DurableObjectNamespace<BillingUsage> | undefined;
  if (!ns) return null;
  const name = tenantKey(tenant); // company ID only
  return { stub: ns.get(ns.idFromName(name)), env, tenant };
}

async function enforceBilling(_toolName: string, amount = 1): Promise<void> {
  const tenant = getTenant();
  const env = getEnv() as any;
  const billing = getBillingStub();
  if (!billing) return; // billing not configured (e.g. local unit tests) - do not block
  const planRow = await withTenant(tenant, env, async (tx) => getCompanyPlan(tx, tenant.orgId));
  const plan = planForName(planRow.plan);
  const usage = await billing.stub.checkAndConsume(monthKey(), plan.monthlyToolCalls, amount);
  if (!usage.allowed) {
    const hideUpgrades = String(env.CHATGPT_LISTING_MODE ?? "").trim() === "1" || String(env.BILLING_HIDE_UPGRADE_LINKS ?? "").trim() === "1";
    const msg = [
      "Usage limit reached for this company's plan.",
      `Plan: ${plan.label} (${plan.name})`,
      `Monthly tool calls: ${usage.used}/${usage.limit} used (resets next month).`,
      "This call was not run, so no usage was consumed.",
      hideUpgrades ? "Contact the workspace admin to change plans." : "Upgrade to continue: use the upgrade_plan tool to get a secure Stripe Checkout link (opens outside chat).",
    ].join("\n");
    const err = new Error(msg) as Error & { status?: number; code?: string; data?: unknown };
    err.status = 402;
    err.code = "plan_limit_reached";
    err.data = { plan: plan.name, used: usage.used, limit: usage.limit, month: usage.month };
    throw err;
  }
}

async function auditTool(toolName: string, result: "ok" | "error" | "denied" | "input_required", meta: Record<string, unknown> = {}) {
  try {
    const tenant = getTenant();
    const env = getEnv();
    logEvent("tool.call", { tool: toolName, orgId: tenant.orgId, userId: tenant.userId, result, ...sanitizeAuditMeta(meta) });
    await withTenant(tenant, env, async (tx) => {
      await tx.query(
        `insert into audit_log (org_id, user_id, tool_name, result, meta) values ($1,$2,$3,$4,$5::jsonb)`,
        [tenant.orgId, tenant.userId, toolName, result, JSON.stringify(sanitizeAuditMeta(meta))],
      );
    });
  } catch {
    // never break the tool call because audit logging failed; also never log secrets
  }
}

function getUserStateStub() {
  const tenant = getTenant();
  const env = getEnv();
  const name = tenantObjectName(tenant); // org:<orgId>:user:<userId> from verified identity
  const id = env.USER_STATE.idFromName(name);
  return env.USER_STATE.get(id);
}

async function enforceWriteRateLimit(toolName: string): Promise<void> {
  const stub = getUserStateStub();
  const result = await stub.consumeWriteRateLimit();
  if (!result.allowed) {
    const err = new Error(
      'Rate limit exceeded for ' + toolName + ': ' + result.limit + ' write-tool calls per ' + result.windowSeconds + ' seconds per user. ' +
      'Try again in ' + result.retryAfterSeconds + ' second(s). Do not retry immediately; wait until the window resets.'
    );
    (err as Error & { status?: number; code?: string; retryAfterSeconds?: number }).status = 429;
    (err as Error & { status?: number; code?: string; retryAfterSeconds?: number }).code = 'rate_limited';
    (err as Error & { status?: number; code?: string; retryAfterSeconds?: number }).retryAfterSeconds = result.retryAfterSeconds;
    throw err;
  }
}

// --- Cursor helpers (opaque to the model) ---
type CursorPayload = { orderedAt: string; orderId: string };

function encodeCursor(payload: CursorPayload): string {
  return btoa(JSON.stringify(payload)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeCursor(cursor?: string): CursorPayload | null {
  if (!cursor) return null;
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((cursor.length + 3) % 4);
    const obj = JSON.parse(atob(padded)) as Partial<CursorPayload>;
    if (typeof obj.orderedAt === "string" && typeof obj.orderId === "string") {
      return { orderedAt: obj.orderedAt, orderId: obj.orderId };
    }
  } catch {
    /* invalid cursor falls through */
  }
  throw new Error("Invalid cursor. Use the nextCursor returned by the previous page.");
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  return String(value);
}

function notFound(message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = 404;
  return err;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// --- Text shaping: hosts such as Claude show the model only the text content ---

function markdownTable(columns: string[], rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "No rows for this question.";
  const header = `| ${columns.join(" | ")} |`;
  const separator = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows
    .slice(0, 20)
    .map((row) => `| ${columns.map((column) => formatCell(row[column])).join(" | ")} |`);
  return [header, separator, ...body].join("\n");
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

function failure(error: unknown) {
  if (isForbidden(error)) {
    return { isError: true as const, content: [{ type: "text" as const, text: (error as Error).message }] };
  }
  if (typeof (error as { status?: unknown })?.status === "number" && (error as { status: number }).status === 404) {
    return { isError: true as const, content: [{ type: "text" as const, text: (error as Error).message }] };
  }
  const message = error instanceof Error ? error.message : String(error);
  // Return only known client errors. Driver and provider messages can include private data.
  const safe = /not configured|No Postgres/i.test(message) ? "The database is not configured for this environment."
    : message.startsWith("Invalid cursor.") ? "Invalid cursor. Use the cursor from the previous page."
    : message.startsWith("Confirmation refused:") ? "Confirmation refused. Review the request and confirm again."
    : message.startsWith("CSV ") ? "Check the CSV header and supply between 1 and 500 valid rows."
    : "The request could not be completed. Check the input and try again.";
  return { isError: true as const, content: [{ type: "text" as const, text: `The tool failed: ${safe}` }] };
}
