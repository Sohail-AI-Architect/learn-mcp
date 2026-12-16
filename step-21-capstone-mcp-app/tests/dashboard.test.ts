import { describe, expect, it } from "vitest";
import {
  DASHBOARD_INTENTS,
  INTENT_PLAN,
  WIDGET_TYPES,
  dashboardText,
  resolveFilters,
  resolvePeriod,
  type Dashboard,
} from "../src/dashboard.ts";
import { DASHBOARD_EVAL_PROMPTS } from "../evals/dashboard-prompts.ts";

/**
 * Step 21 checks the parts that do not need a database: the intent-to-UI map,
 * the period resolution, the plain-text fallback, and the twenty eval prompts.
 * The database-facing behaviour (tenant scoping, real rows) is covered by
 * tests-db/tools.test.ts and the manual browser pass.
 */

describe("intent-to-UI map", () => {
  it("plans every approved intent", () => {
    for (const intent of DASHBOARD_INTENTS) {
      const plan = INTENT_PLAN[intent];
      expect(plan, intent).toBeDefined();
      expect(plan.example.length, `${intent} has an example question`).toBeGreaterThan(10);
      expect(plan.tools, `${intent} uses the dashboard tool`).toContain("show_sales_dashboard");
      expect(plan.widgets.length, `${intent} composes at least one block`).toBeGreaterThan(0);
      for (const widget of plan.widgets) expect(WIDGET_TYPES, `${intent}/${widget}`).toContain(widget);
    }
  });

  it("models different questions as different screens", () => {
    // At least two intents must produce visibly different block sets, which is
    // what the submission checklist asks the learner to show in both clients.
    const sets = new Set(Object.values(INTENT_PLAN).map((plan) => [...plan.widgets].sort().join(",")));
    expect(sets.size).toBeGreaterThanOrEqual(3);
    expect(INTENT_PLAN.customers.widgets).not.toEqual(INTENT_PLAN.cities.widgets);
    expect(INTENT_PLAN.draft.widgets).not.toEqual(INTENT_PLAN.orders.widgets);
  });
});

describe("period resolution", () => {
  const now = new Date(Date.UTC(2026, 4, 15)); // 15 May 2026

  it("resolves this month and last month", () => {
    expect(resolvePeriod("this_month", now)).toMatchObject({ dateFrom: "2026-05-01", dateTo: "2026-05-15" });
    expect(resolvePeriod("last_month", now)).toMatchObject({ dateFrom: "2026-04-01", dateTo: "2026-04-30" });
  });

  it("resolves quarters across the year boundary", () => {
    expect(resolvePeriod("this_quarter", now)).toMatchObject({ dateFrom: "2026-04-01", dateTo: "2026-05-15" });
    expect(resolvePeriod("last_quarter", now)).toMatchObject({ dateFrom: "2026-01-01", dateTo: "2026-03-31" });
  });

  it("resolves years and all time", () => {
    expect(resolvePeriod("this_year", now)).toMatchObject({ dateFrom: "2026-01-01", dateTo: "2026-05-15" });
    expect(resolvePeriod("last_year", now)).toMatchObject({ dateFrom: "2025-01-01", dateTo: "2025-12-31" });
    expect(resolvePeriod("all", now)).toMatchObject({ dateFrom: "1900-01-01", dateTo: "2999-12-31", label: "All time" });
  });
});

describe("filters", () => {
  const now = new Date(Date.UTC(2026, 4, 15));

  it("defaults to all time and no status", () => {
    const filters = resolveFilters({ intent: "overview" }, now);
    expect(filters.period).toBe("all");
    expect(filters.period_label).toBe("All time");
    expect(filters.status).toBeNull();
    expect(filters.customer_id).toBeNull();
  });

  it("labels a custom date range honestly", () => {
    const filters = resolveFilters({ intent: "orders", date_from: "2026-02-01", date_to: "2026-02-28" }, now);
    expect(filters.period_label).toBe("Custom date range");
    expect(filters.date_from).toBe("2026-02-01");
    expect(filters.date_to).toBe("2026-02-28");
  });
});

describe("text fallback", () => {
  it("names the screen, the headline and the blocks", () => {
    const dashboard: Dashboard = {
      intent: "customers",
      title: "Customers · This quarter",
      subtitle: "Your company · This quarter",
      filters: {
        period: "this_quarter",
        period_label: "This quarter",
        date_from: "2026-04-01",
        date_to: "2026-05-15",
        status: null,
        customer_id: null,
        product_id: null,
        month: null,
      },
      widgets: [
        { type: "kpi", title: "Customer value", items: [{ label: "Customers", value: "3" }] },
        {
          type: "table",
          title: "Top customers by revenue",
          columns: [{ key: "customer", label: "Customer" }],
          rows: [{ customer: "Acme" }],
        },
      ],
      suggestions: ["Who are our best customers?"],
      cacheScope: "private",
      generated_at: "2026-05-15T00:00:00.000Z",
    };
    const text = dashboardText(dashboard, "Customers: 3");
    expect(text).toContain("Customers · This quarter");
    expect(text).toContain("Customers: 3");
    expect(text).toContain("Customer value");
    expect(text).toContain("Top customers by revenue");
    expect(text).toContain("Who are our best customers?");
  });
});

describe("dashboard eval prompt set", () => {
  it("has twenty unique, realistic prompts", () => {
    expect(DASHBOARD_EVAL_PROMPTS).toHaveLength(20);
    const ids = new Set(DASHBOARD_EVAL_PROMPTS.map((item) => item.id));
    const prompts = new Set(DASHBOARD_EVAL_PROMPTS.map((item) => item.prompt.toLowerCase()));
    expect(ids.size).toBe(20);
    expect(prompts.size).toBe(20);
    for (const item of DASHBOARD_EVAL_PROMPTS) expect(item.prompt.length).toBeGreaterThan(10);
  });

  it("expects only blocks the intent really composes", () => {
    for (const item of DASHBOARD_EVAL_PROMPTS) {
      const plan = INTENT_PLAN[item.expected_intent];
      expect(plan, `#${item.id} ${item.expected_intent}`).toBeDefined();
      expect(plan.tools, `#${item.id}`).toContain(item.expected_tool);
      for (const widget of item.expected_widgets) {
        expect(WIDGET_TYPES, `#${item.id} ${widget}`).toContain(widget);
        expect(plan.widgets, `#${item.id} ${item.expected_intent} includes ${widget}`).toContain(widget);
      }
    }
  });

  it("covers a spread of intents, including two visibly different screens", () => {
    const intents = new Set(DASHBOARD_EVAL_PROMPTS.map((item) => item.expected_intent));
    expect(intents.size).toBeGreaterThanOrEqual(8);
    expect(intents.has("customers")).toBe(true);
    expect(intents.has("cities")).toBe(true);
  });
});
