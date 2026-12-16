import type { DashboardIntent, WidgetType } from "../src/dashboard.ts";

/**
 * Step 19: twenty realistic prompts with the intent and blocks we expect.
 *
 * The eval checks two things. First, an offline contract check: every expected
 * intent exists in INTENT_PLAN and every expected block is one that intent
 * really composes, so the prompt set cannot drift away from the server.
 * Second, if ANTHROPIC_API_KEY is set, it asks a model to choose an intent for
 * each prompt and records whether it agreed.
 *
 * These are evaluation cases, not unit tests: they belong to the step's
 * evidence, and the server never imports them.
 */

export type DashboardEvalCase = {
  id: number;
  prompt: string;
  expected_intent: DashboardIntent;
  expected_tool: "show_sales_dashboard";
  expected_widgets: WidgetType[];
};

export const DASHBOARD_EVAL_PROMPTS: DashboardEvalCase[] = [
  {
    id: 1,
    prompt: "How did we do last quarter?",
    expected_intent: "overview",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 2,
    prompt: "Give me a sales review for this month.",
    expected_intent: "overview",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 3,
    prompt: "Show revenue by month for this year.",
    expected_intent: "revenue",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 4,
    prompt: "Where does our revenue come from by category?",
    expected_intent: "categories",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 5,
    prompt: "Which products sell best?",
    expected_intent: "products",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 6,
    prompt: "Who are our best customers?",
    expected_intent: "customers",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "table"],
  },
  {
    id: 7,
    prompt: "Where are our customers, and which cities buy the most?",
    expected_intent: "cities",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["chart", "table"],
  },
  {
    id: 8,
    prompt: "Show me the orders we shipped last month.",
    expected_intent: "orders",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 9,
    prompt: "List recent orders with their totals.",
    expected_intent: "orders",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 10,
    prompt: "How many orders are pending or cancelled?",
    expected_intent: "order_status",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 11,
    prompt: "Show the orders that are still pending.",
    expected_intent: "orders",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 12,
    prompt: "What is in my draft order?",
    expected_intent: "draft",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["form", "notice"],
  },
  {
    id: 13,
    prompt: "Start a new order for a customer.",
    expected_intent: "order_entry",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["form"],
  },
  {
    id: 14,
    prompt: "How are my bulk order imports doing?",
    expected_intent: "imports",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "table", "notice"],
  },
  {
    id: 15,
    prompt: "Did my last import finish, and did any rows fail?",
    expected_intent: "imports",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "table", "notice"],
  },
  {
    id: 16,
    prompt: "Show me the status of my year-end sales report.",
    expected_intent: "report",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["report"],
  },
  {
    id: 17,
    prompt: "Has the sales report Workflow finished yet?",
    expected_intent: "report",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["report"],
  },
  {
    id: 18,
    prompt: "How much did we sell last year?",
    expected_intent: "overview",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 19,
    prompt: "Which categories made us the most money this quarter?",
    expected_intent: "categories",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["kpi", "chart", "table"],
  },
  {
    id: 20,
    prompt: "Show my customers by city with how much they bought.",
    expected_intent: "cities",
    expected_tool: "show_sales_dashboard",
    expected_widgets: ["chart", "table"],
  },
];
