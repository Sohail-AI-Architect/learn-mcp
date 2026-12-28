import type { McpServer } from "@modelcontextprotocol/server";
import { describe, it, expect } from "vitest";
import { registerInventoryTools } from "../src/inventory-tools";

type Entry = {
  inputSchema: { parse(value: unknown): unknown };
  invoke(args: unknown): Promise<{ structuredContent?: { confirmation_required?: boolean }; isError?: boolean }>;
};

function catalog() {
  const tools = new Map<string, Entry>();
  let dbAccess = 0;
  const server = {
    registerTool(name: string, def: Pick<Entry, "inputSchema">, invoke: Entry["invoke"]) {
      tools.set(name, { inputSchema: def.inputSchema, invoke });
    },
  };
  registerInventoryTools(server as unknown as McpServer, {
    getTenant: () => ({ userId: "a", orgId: "stock", requestId: "test", role: "member",
      tier: "shared", databaseBinding: "HYPERDRIVE" }),
    getEnv: () => { dbAccess++; throw new Error("No database before confirmation"); },
  });
  return { tools, accessed: () => dbAccess };
}

describe("inventory writes", () => {
  it("requests confirmation before any storage access", async () => {
    const { tools, accessed } = catalog();
    for (const [name, args] of [
      ["receive_stock", { product_id: "tea", quantity: 4, reason: "delivery" }],
      ["create_purchase_order", { supplier_id: "shop", items: [{ product_id: "tea", quantity: 4 }] }],
    ] as const) {
      const tool = tools.get(name)!;
      const result = await tool.invoke(tool.inputSchema.parse(args));
      expect(result.structuredContent?.confirmation_required).toBe(true);
    }
    expect(accessed()).toBe(0);
  });

  it("rejects blank identifiers and zero changes without storage access", async () => {
    const { tools, accessed } = catalog();
    const tool = tools.get("receive_stock")!;
    const args = { product_id: "tea", quantity: 0, reason: "delivery", confirm: true };
    expect(() => tool.inputSchema.parse({ ...args, product_id: " " })).toThrow();
    expect((await tool.invoke(args)).isError).toBe(true);
    expect(accessed()).toBe(0);
  });
});
