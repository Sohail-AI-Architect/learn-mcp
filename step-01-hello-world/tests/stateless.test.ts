import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// The Worker's own fetch handler, reached through the runtime rather than by
// importing src/index.ts, so the test exercises the deployed shape.
const ENDPOINT = "https://example.com/mcp";

type JsonRpcReply = {
  result?: {
    structuredContent?: { message?: string };
    isError?: boolean;
  };
  error?: { code: number; message: string };
};

async function rpc(payload: unknown): Promise<JsonRpcReply> {
  const response = await exports.default.fetch(
    new Request(ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify(payload),
    }),
  );
  expect(response.status).toBe(200);

  // createMcpHandler answers as server-sent events: one `data:` line per message.
  const body = await response.text();
  const dataLine = body.split("\n").find((line) => line.startsWith("data: "));
  expect(dataLine).toBeDefined();
  return JSON.parse(dataLine!.slice("data: ".length)) as JsonRpcReply;
}

describe("stateless /mcp", () => {
  it("gives every concurrent call its own greeting", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Concurrent ${i + 1}`);

    const replies = await Promise.all(
      names.map((name, i) =>
        rpc({
          jsonrpc: "2.0",
          id: i + 1,
          method: "tools/call",
          params: { name: "greet", arguments: { name } },
        }),
      ),
    );

    replies.forEach((reply, i) => {
      expect(reply.error).toBeUndefined();
      expect(reply.result?.structuredContent?.message).toBe(
        `Hello, ${names[i]}! Welcome to Stockroom.`,
      );
    });
  });

  it("returns a protocol error for an unknown tool instead of crashing", async () => {
    const reply = await rpc({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "no_such_tool", arguments: {} },
    });

    expect(reply.error).toBeDefined();
  });
});

it("rejects blank and oversize names at the protocol boundary", async () => {
  for (const name of ["   ", "x".repeat(81)]) {
    const reply = await rpc({ jsonrpc: "2.0", id: 101, method: "tools/call", params: { name: "greet", arguments: { name } } });
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.structuredContent).toBeUndefined();
  }
});
