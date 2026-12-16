import type { McpServer, RegisteredResource } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import ordersTableHtml from "../widgets/dist/orders-table.html?raw";
import salesChartHtml from "../widgets/dist/sales-chart.html?raw";
import orderFormHtml from "../widgets/dist/order-form.html?raw";
import taskStatusHtml from "../widgets/dist/task-status.html?raw";
import dashboardHtml from "../widgets/dist/dashboard.html?raw";

/**
 * The screens this server ships. Tools point at these URIs through
 * `_meta.ui.resourceUri`, so the host knows which widget to render for a result.
 *
 * Each resource is a self-contained HTML file (React and the MCP Apps client
 * are bundled in), so the sandbox needs no network access and no CSP allow-list.
 * The same bundles work in Claude and ChatGPT because they use only the standard
 * MCP Apps APIs.
 */
export const UI_URIS = {
  ordersTable: "ui://stockroom/orders-table.html",
  salesChart: "ui://stockroom/sales-chart.html",
  orderForm: "ui://stockroom/order-form.html",
  taskStatus: "ui://stockroom/task-status.html",
  dashboard: "ui://stockroom/dashboard.html",
} as const;

const BUNDLES: Record<string, { name: string; description: string; html: string }> = {
  [UI_URIS.ordersTable]: {
    name: "Orders table",
    description: "Interactive table of the signed-in company's orders, with a Load more action.",
    html: ordersTableHtml,
  },
  [UI_URIS.salesChart]: {
    name: "Sales summary chart",
    description: "Interactive chart of the signed-in company's revenue, orders by status and top products.",
    html: salesChartHtml,
  },
  [UI_URIS.orderForm]: {
    name: "Order form",
    description: "Interactive form that creates an order by calling create_order through the host.",
    html: orderFormHtml,
  },
  [UI_URIS.taskStatus]: {
    name: "Task status",
    description: "Shows progress/status for a long-running report task.",
    html: taskStatusHtml,
  },
  [UI_URIS.dashboard]: {
    name: "Sales dashboard",
    description: "Intent-driven dashboard composed from KPI, chart, table, form and report blocks, with drill-down, filters, refresh and model-context updates.",
    html: dashboardHtml,
  },
};

/**
 * Registers the UI resources on a server instance. Called per request because
 * this server is stateless: each request builds its own McpServer.
 */
export function registerUiResources(server: McpServer): RegisteredResource[] {
  return Object.entries(BUNDLES).map(([uri, bundle]) =>
    registerAppResource(
      server,
      bundle.name,
      uri,
      {
        description: bundle.description,
        _meta: { ui: { prefersBorder: true } },
      },
      async () => ({
        contents: [
          {
            uri,
            mimeType: RESOURCE_MIME_TYPE,
            text: bundle.html,
          },
        ],
      }),
    ),
  );
}
