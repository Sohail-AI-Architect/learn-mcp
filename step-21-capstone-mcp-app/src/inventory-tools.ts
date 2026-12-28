import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { withTenant, requireRole, type DbEnv, type TenantContext } from "./tenant.ts";
import { listSuppliers, listInventoryProducts, getInventoryDashboard, getPurchaseOrder, createPurchaseOrder, receiveStock } from "./inventory.js";

type GetTenant = () => TenantContext;
type GetEnv = () => DbEnv;

function textResult(text: string, structuredContent?: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text }], ...(structuredContent ? { structuredContent } : {}) };
}
function errResult(error: unknown) {
  const message = error instanceof Error && error.message === "quantity must not be 0"
    ? error.message : "Check the inventory identifiers, quantities and permissions before retrying.";
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

export function registerInventoryTools(server: McpServer, opts: { getTenant: GetTenant; getEnv: GetEnv }) {
  const { getTenant, getEnv } = opts;

  server.registerTool("list_suppliers", {
    title: "List suppliers",
    description: "List suppliers for the signed-in company. Use this before creating a purchase order or when the user asks who supplies products. Returns only this company's suppliers.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    try {
      const tenant = getTenant();
      requireRole(tenant, ["owner","admin","member"], "list_suppliers");
      const rows = await withTenant(tenant, getEnv(), async (tx) => listSuppliers(tx));
      return textResult(`Found ${rows.length} supplier(s).`, { suppliers: rows });
    } catch (e) { return errResult(e); }
  });

  server.registerTool("list_inventory_products", {
    title: "List inventory products and stock levels",
    description: "List inventory products with on-hand stock, reorder point, and supplier. Use for 'show stock', 'what is low', 'inventory levels', or before creating a reorder/purchase order. Read-only; scoped to the signed-in company.",
    inputSchema: z.object({ low_only: z.boolean().optional().describe("Set true to return only products at or below their reorder point.") }),
    outputSchema: z.object({ products: z.array(z.any()), lowStockCount: z.number() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: "ui://stockroom/stock-table.html" } },
  }, async ({ low_only }) => {
    try {
      const tenant = getTenant();
      requireRole(tenant, ["owner","admin","member"], "list_inventory_products");
      const rows = await withTenant(tenant, getEnv(), async (tx) => listInventoryProducts(tx));
      const low = rows.filter((r) => r.on_hand <= r.reorder_point);
      const products = low_only ? low : rows;
      return textResult(`Inventory: ${products.length} product(s), ${low.length} at or below reorder point.`, { products, lowStockCount: low.length });
    } catch (e) { return errResult(e); }
  });

  server.registerTool("show_inventory_dashboard", {
    title: "Show inventory KPI dashboard",
    description: "Show an intent-driven inventory dashboard with KPIs (products, low-stock count, units on hand, stock value), low-stock list, purchase-order status counts, and recent stock movements. Use when the user asks for an overview, dashboard, KPIs, 'how is stock doing', or 'what needs reordering'. Read-only.",
    inputSchema: z.object({
      intent: z.string().trim().min(1).max(200).optional().describe("Optional user intent, e.g. 'low stock', 'overview', 'reorder'. Used to focus the summary text."),
    }),
    outputSchema: z.object({ intent: z.string(), kpis: z.array(z.any()), lowStock: z.array(z.any()), purchaseOrdersByStatus: z.array(z.any()), recentMovements: z.array(z.any()) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: "ui://stockroom/inventory-dashboard.html" } },
  }, async ({ intent }) => {
    try {
      const tenant = getTenant();
      requireRole(tenant, ["owner","admin","member"], "show_inventory_dashboard");
      const data = await withTenant(tenant, getEnv(), async (tx) => getInventoryDashboard(tx));
      const focus = intent ? ` Focus: ${intent}.` : "";
      return textResult(`Inventory dashboard ready.${focus} Low-stock items: ${data.lowStock.length}.`, { intent: intent ?? "overview", ...data });
    } catch (e) { return errResult(e); }
  });

  server.registerTool("get_purchase_order", {
    title: "Get a purchase order",
    description: "Fetch a purchase order by ID, including supplier and line items. Use when the user asks to review/show a PO. Read-only; scoped to the signed-in company.",
    inputSchema: z.object({ po_id: z.string().trim().min(1).max(128) }),
    outputSchema: z.object({ found: z.boolean(), po_id: z.string().optional(), purchaseOrder: z.any().optional() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: "ui://stockroom/purchase-order.html" } },
  }, async ({ po_id }) => {
    try {
      const tenant = getTenant();
      requireRole(tenant, ["owner","admin","member"], "get_purchase_order");
      const po = await withTenant(tenant, getEnv(), async (tx) => getPurchaseOrder(tx, po_id));
      if (!po) return textResult(`Purchase order not found: ${po_id}. Check the ID within your company.`, { found: false, po_id });
      return textResult(`Purchase order ${po.po_id} (${po.status}) for ${po.supplier_name}, ${po.items.length} item(s), total ${po.total}.`, { found: true, purchaseOrder: po });
    } catch (e) { return errResult(e); }
  });

  server.registerTool("create_purchase_order", {
    title: "Create a purchase order",
    description: "Create a purchase order for a supplier with one or more product lines. Use after confirming what to reorder. Validates supplier/product belong to the signed-in company. Destructive/write action (creates a record).",
    inputSchema: z.object({
      supplier_id: z.string().trim().min(1).max(128),
      items: z.array(z.object({ product_id: z.string().trim().min(1).max(128), quantity: z.number().int().positive().max(100000) })).min(1).max(50),
      note: z.string().max(500).optional(),
      confirm: z.boolean().optional().describe("Must be true to create the PO. If false/omitted, the tool returns a confirmation prompt."),
    }),
    outputSchema: z.object({ confirmation_required: z.boolean().optional(), created: z.boolean().optional(), purchaseOrder: z.any().optional(), supplier_id: z.string().optional(), items: z.array(z.any()).optional(), note: z.string().nullable().optional() }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: "ui://stockroom/purchase-order.html" } },
  }, async ({ supplier_id, items, note, confirm }) => {
    try {
      const tenant = getTenant();
      requireRole(tenant, ["owner","admin","member"], "create_purchase_order");
      if (confirm !== true) {
        return textResult(`Confirmation required: create purchase order for supplier ${supplier_id} with ${items.length} line(s)? Call create_purchase_order again with confirm=true after the user confirms.`, { confirmation_required: true, supplier_id, items, note: note ?? null });
      }
      const po = await withTenant(tenant, getEnv(), async (tx) => createPurchaseOrder(tx, { supplier_id, items, note, created_by: tenant.userId }));
      if (!po) throw new Error("Missing purchase order");
      return textResult(`Created purchase order ${po.po_id} (${po.status}) for ${po.supplier_name}, total ${po.total}.`, { created: true, purchaseOrder: po });
    } catch (e) { return errResult(e); }
  });

  server.registerTool("receive_stock", {
    title: "Receive stock / record stock movement",
    description: "Record a stock movement (positive for received/found, negative for sold/damaged). Updates on-hand stock for the product in the signed-in company. Use when stock arrives or is adjusted. Write action; requires confirmation.",
    inputSchema: z.object({
      product_id: z.string().trim().min(1).max(128),
      quantity: z.number().int().min(-100000).max(100000),
      reason: z.string().trim().min(1).max(200),
      confirm: z.boolean().optional().describe("Must be true to apply the movement."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ product_id, quantity, reason, confirm }) => {
    try {
      const tenant = getTenant();
      requireRole(tenant, ["owner","admin","member"], "receive_stock");
      if (quantity === 0) return errResult(new Error("quantity must not be 0"));
      if (confirm !== true) {
        return textResult(`Confirmation required: record stock movement for ${product_id} (delta ${quantity}, reason: ${reason})? Call again with confirm=true.`, { confirmation_required: true, product_id, quantity, reason });
      }
      const result = await withTenant(tenant, getEnv(), async (tx) => receiveStock(tx, { product_id, quantity, reason }));
      return textResult(`Recorded movement ${result.movement_id} for ${product_id}: delta ${result.delta}, on-hand now ${result.on_hand}.`, result);
    } catch (e) { return errResult(e); }
  });

  server.registerTool("open_reorder_form", {
    title: "Open reorder form",
    description: "Open the reorder form UI prefilled with low-stock products for the signed-in company. Use when the user wants to reorder/restock low items. Read-only; the form helps compose a purchase order.",
    inputSchema: z.object({}),
    outputSchema: z.object({ products: z.array(z.any()), lowStock: z.array(z.any()) }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: "ui://stockroom/reorder-form.html" } },
  }, async () => {
    try {
      const tenant = getTenant();
      requireRole(tenant, ["owner","admin","member"], "open_reorder_form");
      const products = await withTenant(tenant, getEnv(), async (tx) => listInventoryProducts(tx));
      const low = products.filter((p) => p.on_hand <= p.reorder_point);
      return textResult(`Reorder form ready. ${low.length} low-stock product(s) suggested.`, { products, lowStock: low });
    } catch (e) { return errResult(e); }
  });
}
