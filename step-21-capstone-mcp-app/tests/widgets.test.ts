import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "../src/server";

/**
 * The UI layer is additive: the same server must still advertise its tools, and
 * each widget tool must point at a real `ui://` resource that reads back as one
 * self-contained MCP Apps HTML bundle.
 *
 * These tests need no database: listing tools and resources, and reading a
 * static widget bundle, happen before any tenant-scoped query.
 */

const EXPECTED: Array<{ tool: string; uri: string }> = [
  { tool: "show_sales_dashboard", uri: "ui://stockroom/dashboard.html" },
  { tool: "list_orders", uri: "ui://stockroom/orders-table.html" },
  { tool: "get_sales_summary", uri: "ui://stockroom/sales-chart.html" },
  { tool: "open_order_form", uri: "ui://stockroom/order-form.html" },
  { tool: "get_report_status", uri: "ui://stockroom/task-status.html" },
  { tool: "list_inventory_products", uri: "ui://stockroom/stock-table.html" },
  { tool: "open_reorder_form", uri: "ui://stockroom/reorder-form.html" },
  { tool: "get_purchase_order", uri: "ui://stockroom/purchase-order.html" },
  { tool: "show_inventory_dashboard", uri: "ui://stockroom/inventory-dashboard.html" },
];

let client: Client;
let server: ReturnType<typeof createServer>;

beforeAll(async () => {
  server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "widgets-test", version: "1.0.0" });
  await client.connect(clientTransport);
});

afterAll(async () => {
  await client.close();
  await server.close();
});

type ToolMeta = { _meta?: { ui?: { resourceUri?: string }; "ui/resourceUri"?: string } };

describe("MCP Apps widgets", () => {
  it("links each widget tool to its ui:// resource", async () => {
    const { tools } = await client.listTools();
    for (const { tool, uri } of EXPECTED) {
      const found = tools.find((candidate) => candidate.name === tool) as (typeof tools)[number] & ToolMeta | undefined;
      expect(found, `${tool} is advertised`).toBeDefined();
      const linked = found?._meta?.ui?.resourceUri ?? found?._meta?.["ui/resourceUri"];
      expect(linked, `${tool} names its widget`).toBe(uri);
    }
  });

  it("registers all ui:// resources", async () => {
    const { resources } = await client.listResources();
    const uris = resources.map((resource) => resource.uri).sort();
    expect(uris).toEqual(EXPECTED.map((entry) => entry.uri).sort());
  });

  it("serves each widget as one self-contained MCP Apps HTML bundle", async () => {
    for (const { uri } of EXPECTED) {
      const result = await client.readResource({ uri });
      expect(result.contents).toHaveLength(1);
      const content = result.contents[0] as { mimeType?: string; text?: string };
      expect(content.mimeType).toBe("text/html;profile=mcp-app");
      const html = content.text ?? "";
      expect(html).toContain('<div id="root"></div>');
      // Portable: no CDN or other external runtime dependency, so the host's
      // sandbox needs no allow-list and the same bundle works in every client.
      expect(html).not.toMatch(/<script[^>]+src=/i);
      expect(html).not.toContain("cdn.");
      expect(html).toContain("<script>");
      expect(html).toContain('name="color-scheme"');
    }
  });

  it("ships the dashboard bridge: drill-down, refresh and model context", async () => {
    const result = await client.readResource({ uri: "ui://stockroom/dashboard.html" });
    const html = (result.contents[0] as { text?: string }).text ?? "";
    // The widget calls the same tenant-checked tool for drill-down and filters,
    // and reports what the user sees back to the model. The minified bundle keeps
    // these string literals, so this catches a widget that silently lost them.
    expect(html).toContain("show_sales_dashboard");
    expect(html).toContain("updateModelContext");
    expect(html).toContain("Refresh");
    expect(html).not.toMatch(/<script[^>]+src=/i);
  });

  it("keeps a text fallback beside every widget result", async () => {
    // A client without MCP Apps gets the tool's text content, so every widget
    // tool must also have an output schema and a text summary in its handler.
    // This checks the schema path: the three widget tools declare structured output.
    const { tools } = await client.listTools();
    for (const { tool } of EXPECTED) {
      const found = tools.find((candidate) => candidate.name === tool);
      expect(found?.outputSchema, `${tool} declares structured output`).toBeDefined();
    }
  });
});
