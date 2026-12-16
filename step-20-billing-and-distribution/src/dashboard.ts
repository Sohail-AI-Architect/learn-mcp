import type { Client } from "pg";

/**
 * Step 20: the intent-driven dashboard.
 *
 * The model chooses one of the approved intents below and the server builds a
 * screen from approved widget blocks (KPI cards, a chart, a table, an order
 * form or a report card). No tool accepts a company or user id: every query is
 * pinned to the caller's verified tenant by the caller's transaction.
 *
 * This module only reads business data. It never opens a transaction or sets
 * the tenant itself; src/server.ts calls it through withTenant().
 */

export const DASHBOARD_INTENTS = [
  "overview",
  "revenue",
  "orders",
  "products",
  "categories",
  "customers",
  "cities",
  "order_status",
  "draft",
  "imports",
  "report",
  "order_entry",
] as const;

export type DashboardIntent = (typeof DASHBOARD_INTENTS)[number];

export const DASHBOARD_PERIODS = [
  "all",
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "this_year",
  "last_year",
] as const;

export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];

export const ORDER_STATUSES = ["pending", "paid", "shipped", "delivered", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const WIDGET_TYPES = ["kpi", "chart", "table", "form", "report", "notice"] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export type DashboardFilters = {
  period: DashboardPeriod;
  period_label: string;
  date_from: string | null;
  date_to: string | null;
  status: string | null;
  customer_id: string | null;
  product_id: string | null;
  month: string | null;
};

export type DrillTarget = {
  intent: DashboardIntent;
  status?: string;
  customer_id?: string;
  product_id?: string;
  month?: string;
  city?: string;
};

export type KpiItem = {
  label: string;
  value: string;
  detail?: string;
  tone?: "default" | "positive" | "warning" | "negative";
  drill?: DrillTarget;
};

export type ChartPoint = {
  label: string;
  value: number;
  display: string;
  drill?: DrillTarget;
};

export type TableColumn = {
  key: string;
  label: string;
  align?: "left" | "right";
  format?: "text" | "money" | "number" | "date";
};

export type TableRow = Record<string, string | number | null>;

export type DashboardWidget =
  | { type: "kpi"; title: string; items: KpiItem[] }
  | { type: "chart"; title: string; subtitle?: string; unit: "money" | "number"; points: ChartPoint[] }
  | { type: "table"; title: string; subtitle?: string; columns: TableColumn[]; rows: TableRow[]; note?: string }
  | {
      type: "form";
      title: string;
      subtitle?: string;
      customers: Array<{ customer_id: string; name: string }>;
      products: Array<{ product_id: string; name: string; list_price: number }>;
      draft: {
        customer_id: string | null;
        items: Array<{ product_id: string; name: string; quantity: number; unit_price: number }>;
        updatedAt: number;
      } | null;
    }
  | {
      type: "report";
      title: string;
      subtitle?: string;
      report: {
        report_id: string;
        year: number;
        status: string;
        current_step: string | null;
        summary_text: string | null;
        error_text: string | null;
        approved_by: string | null;
      } | null;
      text: string;
    }
  | { type: "notice"; title: string; text: string; tone?: "default" | "warning" };

export type Dashboard = {
  intent: DashboardIntent;
  title: string;
  subtitle: string;
  filters: DashboardFilters;
  widgets: DashboardWidget[];
  suggestions: string[];
  cacheScope: "private";
  generated_at: string;
};

export type DashboardInput = {
  intent: DashboardIntent;
  period?: DashboardPeriod;
  date_from?: string;
  date_to?: string;
  status?: OrderStatus;
  customer_id?: string;
  product_id?: string;
  month?: string;
  import_id?: string;
  report_id?: string;
};

export type DraftSnapshot = {
  customer_id: string | null;
  items: Array<{ product_id: string; quantity: number }>;
  updatedAt: number;
};

export type IntentPlan = {
  example: string;
  tools: string[];
  widgets: WidgetType[];
};

/**
 * The approved intent-to-UI map. The monthly-sales-review skill, the eval
 * prompts and the tests all read this table, so the model, the documentation
 * and the server cannot drift apart silently.
 */
export const INTENT_PLAN: Record<DashboardIntent, IntentPlan> = {
  overview: {
    example: "How did we do last quarter?",
    tools: ["show_sales_dashboard", "get_sales_summary", "list_orders"],
    widgets: ["kpi", "chart", "table"],
  },
  revenue: {
    example: "Show me revenue by month and category.",
    tools: ["show_sales_dashboard", "answer_business_question"],
    widgets: ["kpi", "chart", "table"],
  },
  orders: {
    example: "Show me the orders we shipped last month.",
    tools: ["show_sales_dashboard", "list_orders"],
    widgets: ["kpi", "chart", "table"],
  },
  products: {
    example: "Which products sell best?",
    tools: ["show_sales_dashboard", "answer_business_question"],
    widgets: ["kpi", "chart", "table"],
  },
  categories: {
    example: "Where does our revenue come from by category?",
    tools: ["show_sales_dashboard", "answer_business_question"],
    widgets: ["kpi", "chart", "table"],
  },
  customers: {
    example: "Who are our best customers?",
    tools: ["show_sales_dashboard", "answer_business_question"],
    widgets: ["kpi", "table"],
  },
  cities: {
    example: "Where are our customers and which cities buy most?",
    tools: ["show_sales_dashboard", "answer_business_question"],
    widgets: ["chart", "table"],
  },
  order_status: {
    example: "How many orders are pending or cancelled?",
    tools: ["show_sales_dashboard", "list_orders"],
    widgets: ["kpi", "chart", "table"],
  },
  draft: {
    example: "What is in my draft order?",
    tools: ["show_sales_dashboard", "view_draft"],
    widgets: ["kpi", "table", "form", "notice"],
  },
  imports: {
    example: "How are my order imports doing?",
    tools: ["show_sales_dashboard", "get_import_status"],
    widgets: ["kpi", "table", "notice"],
  },
  report: {
    example: "Show me the status of my year-end sales report.",
    tools: ["show_sales_dashboard", "get_report_status"],
    widgets: ["report", "notice"],
  },
  order_entry: {
    example: "Start a new order for a customer.",
    tools: ["show_sales_dashboard", "open_order_form", "create_order"],
    widgets: ["form"],
  },
};

type ResolvedPeriod = { dateFrom: string; dateTo: string; label: string };

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Resolve a model-friendly period into inclusive date bounds, in UTC. */
export function resolvePeriod(period: DashboardPeriod, now = new Date()): ResolvedPeriod {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const quarterStart = Math.floor(month / 3) * 3;
  const firstOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 1));
  const lastOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0));

  switch (period) {
    case "this_month":
      return { dateFrom: isoDate(firstOfMonth(year, month)), dateTo: isoDate(now), label: "This month" };
    case "last_month": {
      const start = firstOfMonth(year, month - 1);
      return { dateFrom: isoDate(start), dateTo: isoDate(lastOfMonth(year, month - 1)), label: "Last month" };
    }
    case "this_quarter":
      return { dateFrom: isoDate(firstOfMonth(year, quarterStart)), dateTo: isoDate(now), label: "This quarter" };
    case "last_quarter": {
      const start = firstOfMonth(year, quarterStart - 3);
      return { dateFrom: isoDate(start), dateTo: isoDate(lastOfMonth(year, quarterStart - 1)), label: "Last quarter" };
    }
    case "this_year":
      return { dateFrom: isoDate(firstOfMonth(year, 0)), dateTo: isoDate(now), label: "This year" };
    case "last_year":
      return { dateFrom: isoDate(firstOfMonth(year - 1, 0)), dateTo: isoDate(lastOfMonth(year - 1, 11)), label: "Last year" };
    case "all":
    default:
      return { dateFrom: "1900-01-01", dateTo: "2999-12-31", label: "All time" };
  }
}

export function resolveFilters(input: DashboardInput, now = new Date()): DashboardFilters {
  const resolved = resolvePeriod(input.period ?? "all", now);
  const dateFrom = input.date_from ?? resolved.dateFrom;
  const dateTo = input.date_to ?? resolved.dateTo;
  return {
    period: input.period ?? "all",
    period_label: input.date_from || input.date_to ? "Custom date range" : resolved.label,
    date_from: dateFrom,
    date_to: dateTo,
    status: input.status ?? null,
    customer_id: input.customer_id ?? null,
    product_id: input.product_id ?? null,
    month: input.month ?? null,
  };
}

type QueryFilter = { sql: string; params: unknown[] };

function orderFilter(orgId: string, filters: DashboardFilters): QueryFilter {
  const params: unknown[] = [orgId];
  const where = ["o.org_id = $1"];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (filters.date_from) where.push(`o.ordered_at >= ${add(filters.date_from)}::date`);
  if (filters.date_to) where.push(`o.ordered_at < (${add(filters.date_to)}::date + interval '1 day')`);
  if (filters.month) where.push(`date_trunc('month', o.ordered_at) = ${add(filters.month)}::date`);
  if (filters.status) where.push(`o.status = ${add(filters.status)}`);
  if (filters.customer_id) where.push(`o.customer_id = ${add(filters.customer_id)}`);
  return { sql: where.join(" and "), params };
}

function money(value: unknown): number {
  return Math.round(Number(value ?? 0) * 100) / 100;
}

function dateText(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
}

function intentTitle(intent: DashboardIntent, label: string): string {
  const names: Record<DashboardIntent, string> = {
    overview: "Sales overview",
    revenue: "Revenue",
    orders: "Orders",
    products: "Products",
    categories: "Revenue by category",
    customers: "Customers",
    cities: "Customers by city",
    order_status: "Order status",
    draft: "Draft order",
    imports: "Order imports",
    report: "Sales reports",
    order_entry: "New order",
  };
  return `${names[intent]} · ${label}`;
}

function suggestionsFor(intent: DashboardIntent): string[] {
  const common = ["How did we do last quarter?", "Which products sell best?", "Show me pending orders"];
  if (intent === "draft") return ["Add an item to my draft", "Start a new order", "Submit my draft order"];
  if (intent === "imports") return ["Show my latest import", "Start a bulk import", "Show pending orders"];
  if (intent === "report") return ["Generate a year-end report", "Show the last report", "How did we do this year?"];
  if (intent === "order_entry") return ["Show my draft order", "Show recent orders", "Which customers buy most?"];
  return common;
}

type Totals = {
  order_count: number;
  revenue: number;
  average_order_value: number;
  customer_count: number;
  units: number;
};

async function readTotals(tx: Client, filter: QueryFilter): Promise<Totals> {
  const result = await tx.query(
    `select count(distinct o.order_id)::int as order_count,
            coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as revenue,
            coalesce(round((sum(i.quantity * i.unit_price) / nullif(count(distinct o.order_id), 0))::numeric, 2), 0)::float8 as average_order_value,
            count(distinct o.customer_id)::int as customer_count,
            coalesce(sum(i.quantity), 0)::int as units
     from orders o
     left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     where ${filter.sql}`,
    filter.params,
  );
  const row = result.rows[0] as Record<string, unknown> | undefined;
  return {
    order_count: Number(row?.order_count ?? 0),
    revenue: money(row?.revenue),
    average_order_value: money(row?.average_order_value),
    customer_count: Number(row?.customer_count ?? 0),
    units: Number(row?.units ?? 0),
  };
}

async function readMonthly(tx: Client, filter: QueryFilter): Promise<ChartPoint[]> {
  const result = await tx.query(
    `select to_char(date_trunc('month', o.ordered_at), 'YYYY-MM') as month,
            coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as revenue
     from orders o
     left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     where ${filter.sql}
     group by 1 order by 1`,
    filter.params,
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    label: String(row.month),
    value: money(row.revenue),
    display: `$${money(row.revenue).toFixed(2)}`,
    drill: { intent: "revenue", month: String(row.month) },
  }));
}

async function readStatus(tx: Client, filter: QueryFilter): Promise<Array<{ status: string; orders: number; revenue: number }>> {
  const result = await tx.query(
    `select o.status, count(distinct o.order_id)::int as orders,
            coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as revenue
     from orders o
     left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     where ${filter.sql}
     group by o.status order by orders desc, o.status`,
    filter.params,
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    status: String(row.status),
    orders: Number(row.orders),
    revenue: money(row.revenue),
  }));
}

async function readTopProducts(tx: Client, filter: QueryFilter, limit = 8): Promise<Array<{ product_id: string; product: string; units: number; revenue: number }>> {
  const result = await tx.query(
    `select p.product_id, p.name as product, sum(i.quantity)::int as units,
            round(sum(i.quantity * i.unit_price)::numeric, 2)::float8 as revenue
     from orders o
     join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     join products p on p.org_id = i.org_id and p.product_id = i.product_id
     where ${filter.sql}
     group by p.product_id, p.name
     order by revenue desc, p.name
     limit $${filter.params.length + 1}`,
    [...filter.params, limit],
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    product_id: String(row.product_id),
    product: String(row.product),
    units: Number(row.units),
    revenue: money(row.revenue),
  }));
}

async function readCategories(tx: Client, filter: QueryFilter): Promise<Array<{ category: string; units: number; revenue: number }>> {
  const result = await tx.query(
    `select c.name as category, sum(i.quantity)::int as units,
            round(sum(i.quantity * i.unit_price)::numeric, 2)::float8 as revenue
     from orders o
     join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     join products p on p.org_id = i.org_id and p.product_id = i.product_id
     join categories c on c.org_id = p.org_id and c.category_id = p.category_id
     where ${filter.sql}
     group by c.name order by revenue desc, c.name`,
    filter.params,
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    category: String(row.category),
    units: Number(row.units),
    revenue: money(row.revenue),
  }));
}

async function readCustomers(tx: Client, filter: QueryFilter, limit = 8): Promise<Array<{ customer_id: string; customer: string; email: string | null; orders: number; revenue: number }>> {
  const result = await tx.query(
    `select cu.customer_id, cu.name as customer, cu.email,
            count(distinct o.order_id)::int as orders,
            round(sum(i.quantity * i.unit_price)::numeric, 2)::float8 as revenue
     from customers cu
     join orders o on o.org_id = cu.org_id and o.customer_id = cu.customer_id
     join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     where cu.org_id = $1 and ${filter.sql.replace(/\bo\./g, "o.")}
     group by cu.customer_id, cu.name, cu.email
     order by revenue desc, customer
     limit $${filter.params.length + 1}`,
    [...filter.params, limit],
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    customer_id: String(row.customer_id),
    customer: String(row.customer),
    email: row.email == null ? null : String(row.email),
    orders: Number(row.orders),
    revenue: money(row.revenue),
  }));
}

async function readCities(tx: Client, filter: QueryFilter): Promise<Array<{ city: string; customers: number; orders: number; revenue: number }>> {
  const result = await tx.query(
    `select cu.city, count(distinct cu.customer_id)::int as customers,
            count(distinct o.order_id)::int as orders,
            coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as revenue
     from customers cu
     left join orders o on o.org_id = cu.org_id and o.customer_id = cu.customer_id
     left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     where cu.org_id = $1
       and (o.order_id is null or (${filter.sql}))
     group by cu.city order by revenue desc, cu.city`,
    filter.params,
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    city: String(row.city ?? "Unknown"),
    customers: Number(row.customers),
    orders: Number(row.orders),
    revenue: money(row.revenue),
  }));
}

async function readRecentOrders(tx: Client, filter: QueryFilter, limit = 12): Promise<Array<{ order_id: string; ordered_at: string; customer: string; status: string; items: number; total: number }>> {
  const result = await tx.query(
    `select o.order_id, o.ordered_at, c.name as customer, o.status,
            count(i.line_no)::int as items,
            coalesce(round(sum(i.quantity * i.unit_price)::numeric, 2), 0)::float8 as total
     from orders o
     join customers c on c.org_id = o.org_id and c.customer_id = o.customer_id
     left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
     where ${filter.sql}
     group by o.order_id, o.ordered_at, c.name, o.status
     order by o.ordered_at desc, o.order_id desc
     limit $${filter.params.length + 1}`,
    [...filter.params, limit],
  );
  return (result.rows as Array<Record<string, unknown>>).map((row) => ({
    order_id: String(row.order_id),
    ordered_at: dateText(row.ordered_at),
    customer: String(row.customer),
    status: String(row.status),
    items: Number(row.items),
    total: money(row.total),
  }));
}

async function readImports(tx: Client, orgId: string, importId?: string): Promise<Array<Record<string, unknown>>> {
  const params: unknown[] = [orgId];
  let sql = `select import_id, status, total_rows, processed_rows, failed_rows, note, created_at
             from order_imports where org_id = $1`;
  if (importId) {
    params.push(importId);
    sql += ` and import_id = $2`;
  }
  sql += ` order by created_at desc limit 5`;
  const result = await tx.query(sql, params);
  return result.rows as Array<Record<string, unknown>>;
}

async function readReports(tx: Client, orgId: string, reportId?: string): Promise<Array<Record<string, unknown>>> {
  const params: unknown[] = [orgId];
  let sql = `select report_id, year, status, current_step, summary_text, error_text, approved_by, created_at
             from sales_reports where org_id = $1`;
  if (reportId) {
    params.push(reportId);
    sql += ` and report_id = $2`;
  }
  sql += ` order by created_at desc limit 5`;
  const result = await tx.query(sql, params);
  return result.rows as Array<Record<string, unknown>>;
}

async function readOrderFormOptions(tx: Client, orgId: string): Promise<{
  customers: Array<{ customer_id: string; name: string }>;
  products: Array<{ product_id: string; name: string; list_price: number }>;
}> {
  const customers = await tx.query(
    `select customer_id, name from customers where org_id = $1 order by name limit 100`,
    [orgId],
  );
  const products = await tx.query(
    `select product_id, name, list_price::float8 as list_price from products where org_id = $1 order by name limit 200`,
    [orgId],
  );
  return {
    customers: (customers.rows as Array<Record<string, unknown>>).map((row) => ({
      customer_id: String(row.customer_id),
      name: String(row.name),
    })),
    products: (products.rows as Array<Record<string, unknown>>).map((row) => ({
      product_id: String(row.product_id),
      name: String(row.name),
      list_price: money(row.list_price),
    })),
  };
}

async function readDraftDetails(
  tx: Client,
  orgId: string,
  draft: DraftSnapshot | null,
): Promise<{
  customer_id: string | null;
  items: Array<{ product_id: string; name: string; quantity: number; unit_price: number }>;
  updatedAt: number;
} | null> {
  if (!draft) return null;
  const productIds = draft.items.map((item) => item.product_id);
  const products = productIds.length
    ? await tx.query(
        `select product_id, name, list_price::float8 as list_price
         from products where org_id = $1 and product_id = any($2::text[])`,
        [orgId, productIds],
      )
    : { rows: [] as Array<Record<string, unknown>> };
  const byId = new Map((products.rows as Array<Record<string, unknown>>).map((row) => [String(row.product_id), row]));
  return {
    customer_id: draft.customer_id,
    items: draft.items.map((item) => {
      const product = byId.get(item.product_id);
      return {
        product_id: item.product_id,
        name: product ? String(product.name) : item.product_id,
        quantity: item.quantity,
        unit_price: product ? money(product.list_price) : 0,
      };
    }),
    updatedAt: draft.updatedAt,
  };
}

function kpiWidget(title: string, items: KpiItem[]): DashboardWidget {
  return { type: "kpi", title, items };
}

function chartWidget(title: string, points: ChartPoint[], unit: "money" | "number", subtitle?: string): DashboardWidget {
  return { type: "chart", title, points, unit, ...(subtitle ? { subtitle } : {}) };
}

function tableWidget(
  title: string,
  columns: TableColumn[],
  rows: TableRow[],
  options: { subtitle?: string; note?: string } = {},
): DashboardWidget {
  return { type: "table", title, columns, rows, ...options };
}

export async function buildDashboard(
  tx: Client,
  orgId: string,
  input: DashboardInput,
  draft: DraftSnapshot | null = null,
  now = new Date(),
): Promise<Dashboard> {
  const filters = resolveFilters(input, now);
  const filter = orderFilter(orgId, filters);
  const widgets: DashboardWidget[] = [];

  switch (input.intent) {
    case "overview": {
      const totals = await readTotals(tx, filter);
      const monthly = await readMonthly(tx, filter);
      const status = await readStatus(tx, filter);
      const products = await readTopProducts(tx, filter, 6);
      widgets.push(
        kpiWidget("Headline", [
          { label: "Revenue", value: `$${totals.revenue.toFixed(2)}` },
          { label: "Orders", value: String(totals.order_count), drill: { intent: "orders" } },
          { label: "Average order", value: `$${totals.average_order_value.toFixed(2)}` },
          { label: "Customers", value: String(totals.customer_count), drill: { intent: "customers" } },
        ]),
        chartWidget("Revenue by month", monthly, "money"),
        chartWidget(
          "Orders by status",
          status.map((row) => ({
            label: row.status,
            value: row.orders,
            display: `${row.orders} order${row.orders === 1 ? "" : "s"}`,
            drill: { intent: "orders", status: row.status },
          })),
          "number",
          "Click a status to open those orders",
        ),
        tableWidget(
          "Top products",
          [
            { key: "product", label: "Product" },
            { key: "units", label: "Units", align: "right", format: "number" },
            { key: "revenue", label: "Revenue", align: "right", format: "money" },
          ],
          products.map((row) => ({ product: row.product, units: row.units, revenue: row.revenue })),
          { note: "The table is small on purpose: totals are computed on the server." },
        ),
      );
      break;
    }

    case "revenue": {
      const totals = await readTotals(tx, filter);
      const monthly = await readMonthly(tx, filter);
      const categories = await readCategories(tx, filter);
      widgets.push(
        kpiWidget("Revenue", [
          { label: "Revenue", value: `$${totals.revenue.toFixed(2)}` },
          { label: "Orders", value: String(totals.order_count) },
          { label: "Average order", value: `$${totals.average_order_value.toFixed(2)}` },
          { label: "Units", value: String(totals.units) },
        ]),
        chartWidget("Revenue by month", monthly, "money"),
        chartWidget(
          "Revenue by category",
          categories.map((row) => ({
            label: row.category,
            value: row.revenue,
            display: `$${row.revenue.toFixed(2)}`,
            drill: { intent: "categories" },
          })),
          "money",
        ),
        tableWidget(
          "Category detail",
          [
            { key: "category", label: "Category" },
            { key: "units", label: "Units", align: "right", format: "number" },
            { key: "revenue", label: "Revenue", align: "right", format: "money" },
          ],
          categories.map((row) => ({ category: row.category, units: row.units, revenue: row.revenue })),
        ),
      );
      break;
    }

    case "orders":
    case "order_status": {
      const totals = await readTotals(tx, filter);
      const status = await readStatus(tx, filter);
      const orders = await readRecentOrders(tx, filter, input.intent === "orders" ? 12 : 8);
      widgets.push(
        kpiWidget("Order health", [
          { label: "Orders", value: String(totals.order_count) },
          { label: "Revenue", value: `$${totals.revenue.toFixed(2)}` },
          {
            label: "Pending",
            value: String(status.find((row) => row.status === "pending")?.orders ?? 0),
            tone: "warning",
            drill: { intent: "orders", status: "pending" },
          },
          {
            label: "Cancelled",
            value: String(status.find((row) => row.status === "cancelled")?.orders ?? 0),
            tone: "negative",
            drill: { intent: "orders", status: "cancelled" },
          },
        ]),
        chartWidget(
          "Orders by status",
          status.map((row) => ({
            label: row.status,
            value: row.orders,
            display: `${row.orders} order${row.orders === 1 ? "" : "s"}`,
            drill: { intent: "orders", status: row.status },
          })),
          "number",
          "Click a status to filter the orders table",
        ),
        tableWidget(
          "Recent orders",
          [
            { key: "order_id", label: "Order" },
            { key: "ordered_at", label: "Date", format: "date" },
            { key: "customer", label: "Customer" },
            { key: "status", label: "Status" },
            { key: "items", label: "Items", align: "right", format: "number" },
            { key: "total", label: "Total", align: "right", format: "money" },
          ],
          orders.map((row) => ({ ...row })),
          { note: orders.length ? "Showing the newest matching orders. Ask for more to page through the list." : "No orders matched these filters." },
        ),
      );
      break;
    }

    case "products": {
      const totals = await readTotals(tx, filter);
      const products = await readTopProducts(tx, filter, 10);
      widgets.push(
        kpiWidget("Product performance", [
          { label: "Revenue", value: `$${totals.revenue.toFixed(2)}` },
          { label: "Units sold", value: String(totals.units) },
          { label: "Orders", value: String(totals.order_count) },
          { label: "Top product", value: products[0]?.product ?? "No sales yet" },
        ]),
        chartWidget(
          "Top products by revenue",
          products.map((row) => ({
            label: row.product,
            value: row.revenue,
            display: `$${row.revenue.toFixed(2)}`,
            drill: { intent: "products", product_id: row.product_id },
          })),
          "money",
          "Click a product to focus on it",
        ),
        tableWidget(
          "Product detail",
          [
            { key: "product", label: "Product" },
            { key: "units", label: "Units", align: "right", format: "number" },
            { key: "revenue", label: "Revenue", align: "right", format: "money" },
          ],
          products.map((row) => ({ product: row.product, units: row.units, revenue: row.revenue })),
        ),
      );
      break;
    }

    case "categories": {
      const totals = await readTotals(tx, filter);
      const categories = await readCategories(tx, filter);
      widgets.push(
        kpiWidget("Categories", [
          { label: "Revenue", value: `$${totals.revenue.toFixed(2)}` },
          { label: "Categories", value: String(categories.length) },
          { label: "Units", value: String(totals.units) },
          { label: "Orders", value: String(totals.order_count) },
        ]),
        chartWidget(
          "Revenue by category",
          categories.map((row) => ({
            label: row.category,
            value: row.revenue,
            display: `$${row.revenue.toFixed(2)}`,
          })),
          "money",
        ),
        tableWidget(
          "Category detail",
          [
            { key: "category", label: "Category" },
            { key: "units", label: "Units", align: "right", format: "number" },
            { key: "revenue", label: "Revenue", align: "right", format: "money" },
          ],
          categories.map((row) => ({ category: row.category, units: row.units, revenue: row.revenue })),
        ),
      );
      break;
    }

    case "customers": {
      const totals = await readTotals(tx, filter);
      const customers = await readCustomers(tx, filter, 10);
      widgets.push(
        kpiWidget("Customer value", [
          { label: "Customers", value: String(totals.customer_count) },
          { label: "Revenue", value: `$${totals.revenue.toFixed(2)}` },
          { label: "Orders", value: String(totals.order_count) },
          { label: "Top customer", value: customers[0]?.customer ?? "No customers yet" },
        ]),
        tableWidget(
          "Top customers by revenue",
          [
            { key: "customer", label: "Customer" },
            { key: "orders", label: "Orders", align: "right", format: "number" },
            { key: "revenue", label: "Revenue", align: "right", format: "money" },
          ],
          customers.map((row) => ({ customer: row.customer, orders: row.orders, revenue: row.revenue })),
          { note: "Emails are deliberately left out of this screen; the server sends only what the view needs." },
        ),
      );
      break;
    }

    case "cities": {
      const cities = await readCities(tx, filter);
      widgets.push(
        chartWidget(
          "Revenue by city",
          cities.map((row) => ({
            label: row.city,
            value: row.revenue,
            display: `$${row.revenue.toFixed(2)}`,
            drill: { intent: "cities", city: row.city },
          })),
          "money",
        ),
        tableWidget(
          "Cities",
          [
            { key: "city", label: "City" },
            { key: "customers", label: "Customers", align: "right", format: "number" },
            { key: "orders", label: "Orders", align: "right", format: "number" },
            { key: "revenue", label: "Revenue", align: "right", format: "money" },
          ],
          cities.map((row) => ({ ...row })),
        ),
      );
      break;
    }

    case "draft": {
      const draftView = await readDraftDetails(tx, orgId, draft);
      const options = await readOrderFormOptions(tx, orgId);
      if (!draftView || (draftView.items.length === 0 && !draftView.customer_id)) {
        widgets.push({
          type: "notice",
          title: "Your draft is empty",
          text: "Add a product with add_to_draft, or start a new order below. The draft is stored in your own Durable Object, not in the shared database.",
        });
      } else {
        const total = draftView.items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
        widgets.push(
          kpiWidget("Draft summary", [
            { label: "Lines", value: String(draftView.items.length) },
            { label: "Units", value: String(draftView.items.reduce((sum, item) => sum + item.quantity, 0)) },
            { label: "Estimated total", value: `$${money(total).toFixed(2)}` },
            {
              label: "Customer",
              value: draftView.customer_id ? "Selected" : "Not set",
              tone: draftView.customer_id ? "positive" : "warning",
            },
          ]),
          tableWidget(
            "Draft items",
            [
              { key: "product", label: "Product" },
              { key: "quantity", label: "Quantity", align: "right", format: "number" },
              { key: "unit_price", label: "Unit price", align: "right", format: "money" },
              { key: "line_total", label: "Line total", align: "right", format: "money" },
            ],
            draftView.items.map((item) => ({
              product: item.name,
              quantity: item.quantity,
              unit_price: item.unit_price,
              line_total: money(item.unit_price * item.quantity),
            })),
          ),
        );
      }
      widgets.push({
        type: "form",
        title: "Continue with an order",
        subtitle: "The form calls create_order through the host, so the server still checks your company and role.",
        customers: options.customers,
        products: options.products,
        draft: draftView,
      });
      break;
    }

    case "imports": {
      const imports = await readImports(tx, orgId, input.import_id);
      if (imports.length === 0) {
        widgets.push({
          type: "notice",
          title: "No order imports yet",
          text: "Start one with bulk_import_orders, then ask again. Import status is stored in Neon; the queue only carries the work.",
          tone: "warning",
        });
      } else {
        const completed = imports.filter((row) => ["completed", "completed_with_errors"].includes(String(row.status))).length;
        const failed = imports.reduce((sum, row) => sum + Number(row.failed_rows ?? 0), 0);
        widgets.push(
          kpiWidget("Import health", [
            { label: "Recent imports", value: String(imports.length) },
            { label: "Finished", value: String(completed) },
            { label: "Failed rows", value: String(failed), tone: failed ? "warning" : "default" },
            { label: "In progress", value: String(imports.filter((row) => ["queued", "processing"].includes(String(row.status))).length) },
          ]),
          tableWidget(
            "Recent imports",
            [
              { key: "import_id", label: "Import" },
              { key: "status", label: "Status" },
              { key: "total_rows", label: "Rows", align: "right", format: "number" },
              { key: "processed_rows", label: "Ok", align: "right", format: "number" },
              { key: "failed_rows", label: "Failed", align: "right", format: "number" },
              { key: "created_at", label: "Started", format: "date" },
            ],
            imports.map((row) => ({
              import_id: String(row.import_id),
              status: String(row.status),
              total_rows: Number(row.total_rows ?? 0),
              processed_rows: Number(row.processed_rows ?? 0),
              failed_rows: Number(row.failed_rows ?? 0),
              created_at: dateText(row.created_at),
            })),
            { note: "The widget reads the status recorded in Neon; it never reads the queue directly." },
          ),
        );
      }
      break;
    }

    case "report": {
      const reports = await readReports(tx, orgId, input.report_id);
      for (const row of reports) {
        widgets.push({
          type: "report",
          title: "Sales report",
          subtitle: `Year ${Number(row.year)}`,
          report: {
            report_id: String(row.report_id),
            year: Number(row.year),
            status: String(row.status),
            current_step: row.current_step == null ? null : String(row.current_step),
            summary_text: row.summary_text == null ? null : String(row.summary_text),
            error_text: row.error_text == null ? null : String(row.error_text),
            approved_by: row.approved_by == null ? null : String(row.approved_by),
          },
          text: "The report is a Workflow run. The card reads the run's latest status from Neon.",
        });
      }
      if (reports.length === 0) {
        widgets.push({
          type: "notice",
          title: "No sales reports yet",
          text: "Start a year-end report with generate_sales_report. The Workflow will keep running after the chat turn ends, and this screen can check it later.",
          tone: "warning",
        });
      }
      break;
    }

    case "order_entry": {
      const options = await readOrderFormOptions(tx, orgId);
      const draftView = await readDraftDetails(tx, orgId, draft);
      widgets.push({
        type: "form",
        title: "New order",
        subtitle: "Customers and products come from your company only. The server checks the order when it is created.",
        customers: options.customers,
        products: options.products,
        draft: draftView,
      });
      break;
    }
  }

  const totalsForText = widgets.some((widget) => widget.type === "kpi")
    ? undefined
    : await readTotals(tx, filter);
  const firstKpi = widgets.find((widget): widget is Extract<DashboardWidget, { type: "kpi" }> => widget.type === "kpi");
  const headline = firstKpi
    ? `${firstKpi.items[0]?.label}: ${firstKpi.items[0]?.value}`
    : totalsForText
      ? `Orders: ${totalsForText.order_count}, revenue: $${totalsForText.revenue.toFixed(2)}`
      : `${filters.period_label}`;

  return {
    intent: input.intent,
    title: intentTitle(input.intent, filters.period_label),
    subtitle: `Your company · ${filters.period_label}`,
    filters,
    widgets,
    suggestions: suggestionsFor(input.intent),
    cacheScope: "private",
    generated_at: new Date().toISOString(),
  };
}

/** A short text fallback for clients that do not render MCP Apps. */
export function dashboardText(dashboard: Dashboard, headline: string): string {
  const blocks = dashboard.widgets.map((widget) => {
    if (widget.type === "kpi" || widget.type === "chart" || widget.type === "table") return widget.title;
    if (widget.type === "form") return widget.title;
    if (widget.type === "report") return widget.title;
    return widget.title;
  });
  return `${dashboard.title}: ${headline}. ` +
    `The dashboard shows ${blocks.join(", ")}. ` +
    (dashboard.suggestions.length ? `Follow-ups: ${dashboard.suggestions.slice(0, 3).join("; ")}.` : "");
}
