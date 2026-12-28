import { McpServer } from "@modelcontextprotocol/server";
import { AsyncLocalStorage } from "node:async_hooks";
import type { DbClient as Client } from "./db.ts";
import { z } from "zod";
import { getContext } from "./context";
import { isForbidden, requireRole } from "./identity";
import { forTenant, withPgClient } from "./db";
import { ensureSeed } from "./seed";
import {
  BUSINESS_QUESTIONS,
  QUESTION_HELP,
  compareDesigns,
  runBusinessQuestion,
} from "./sales";
import { describeSchema } from "./schema";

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
  const server = new McpServer({ name: "learn-mcp-step-06", version: "0.1.0" });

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
        const { identity } = getContext();
        requireRole(identity, ["owner", "admin"], "list_company_members");
        const db = getDb();
        const rows = await db
          .prepare(
            `SELECT m.userId as userId, m.role as role, u.email as email, u.name as name
             FROM member m LEFT JOIN "user" u ON u.id = m.userId
             WHERE m.organizationId = ? ORDER BY m.createdAt ASC`,
          )
          .bind(identity.orgId)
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
          structuredContent: { members, orgId: identity.orgId },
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
        const { identity } = getContext();
        const tables = await withBusinessDb((client) =>
          forTenant(client, { orgId: identity.orgId }, (tx) => describeSchema(tx)),
        );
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
        const { identity } = getContext();
        const result = await withBusinessDb((client) =>
          forTenant(client, { orgId: identity.orgId }, async (tx) => {
            const seeded = await ensureSeed(tx, identity.orgId, false);
            const answer = await runBusinessQuestion(tx, identity.orgId, question, limit ?? 5);
            return { seeded, answer };
          }),
        );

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
        const { identity } = getContext();
        const result = await withBusinessDb((client) =>
          forTenant(client, { orgId: identity.orgId }, async (tx) => {
            const seeded = await ensureSeed(tx, identity.orgId, false);
            const comparison = await compareDesigns(tx, identity.orgId);
            return { seeded, comparison };
          }),
        );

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

  server.registerTool(
    "list_orders",
    {
      title: "List orders (paged)",
      description:
        "List YOUR company's orders with filters and cursor pagination. " +
        "Filters: status, customer_id, date_from, date_to (YYYY-MM-DD). " +
        "Returns a compact page (default 10, max 50) ordered newest-first with a deterministic tie-breaker, " +
        "plus nextCursor and hasMore. Use nextCursor to fetch the next page.",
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
    },
    async ({ status, customer_id, date_from, date_to, limit, cursor }) => {
      try {
        const { identity } = getContext();
        const pageSize = Math.min(Math.max(limit ?? 10, 1), 50);
        const decoded = decodeCursor(cursor);
        const result = await withBusinessDb((client) =>
          forTenant(client, { orgId: identity.orgId }, async (tx) => {
            const params: unknown[] = [identity.orgId];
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
          }),
        );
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

  server.registerTool(
    "get_sales_summary",
    {
      title: "Get sales summary",
      description:
        "Return aggregated sales metrics for YOUR company: order count, revenue, average order value, " +
        "breakdown by status, and top products by revenue. Scoped to the signed-in company. " +
        "Optional filters: date_from, date_to (YYYY-MM-DD).",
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
    },
    async ({ date_from, date_to }) => {
      try {
        const { identity } = getContext();
        const summary = await withBusinessDb((client) =>
          forTenant(client, { orgId: identity.orgId }, async (tx) => {
            const params: unknown[] = [identity.orgId];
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
          }),
        );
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

  server.registerTool(
    "create_order",
    {
      title: "Create an order",
      description:
        "Create a new order for YOUR company. Validates the customer and products, copies each product's current " +
        "list price into order_items.unit_price, computes the total, and inserts the order + items in one transaction. " +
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
        const { identity } = getContext();
        const created = await withBusinessDb((client) =>
          forTenant(client, { orgId: identity.orgId }, async (tx) => {
            // Customer must exist in this tenant (RLS + explicit filter => identical not-found).
            const cust = await tx.query(
              "select customer_id from customers where org_id = $1 and customer_id = $2",
              [identity.orgId, customer_id],
            );
            if (cust.rowCount !== 1) throw notFound("Customer not found.");

            // Resolve products and lock in current prices.
            const productIds = items.map((i) => i.product_id);
            const prod = await tx.query(
              "select product_id, list_price::float8 as list_price from products where org_id = $1 and product_id = any($2::text[])",
              [identity.orgId, productIds],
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
              [identity.orgId, orderId, customer_id],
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
                [identity.orgId, orderId, lineNo, item.product_id, item.quantity, unitPrice],
              );
            }
            return { order_id: orderId, status: "pending", item_count: items.length, total: round2(total) };
          }),
        );
        return {
          content: [{ type: "text", text: `Created order ${created.order_id} (pending) with ${created.item_count} item(s), total $${created.total.toFixed(2)}.` }],
          structuredContent: created,
        };
      } catch (error) { return failure(error); }
    },
  );

  return server;
}

// --- Per-request resources (set by the /mcp handler, never from module scope) ---

type RequestResources = { d1: D1Database; databaseUrl: string };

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

/**
 * One Postgres connection per tool call, closed when the call ends. The
 * connection string comes from the Hyperdrive binding, never a tool argument.
 */
async function withBusinessDb<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const { databaseUrl } = resources();
  if (!databaseUrl) {
    throw new Error(
      "The sales database is not configured on this server: the HYPERDRIVE binding has no connection string. Check cloudflare.config.ts and, locally, CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in .env.",
    );
  }
  return withPgClient(databaseUrl, work);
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
