import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// The Worker's own fetch handler, reached through the runtime rather than by
// importing src/index.ts, so every test exercises the deployed shape and the
// real NOTES binding from cloudflare.config.ts.
const ENDPOINT = "https://example.com/mcp";

// The list-changed notification (create or delete of a note) is not asserted
// here: the Workers runtime forbids reading a live response body stream
// created by the Worker's own handler, so a subscriptions/listen stream
// cannot be held open from a test. The step's two-curl demo covers it.

// The generated types mark the entry module's `default` export as optional,
// because cloudflare.config.ts names the entry point by path and cf cannot infer
// its shape from a string. This Worker cannot serve anything without it, so fail
// with a readable message rather than asserting on every call.
function mainWorker() {
  const handler = exports.default;
  if (handler === undefined) {
    throw new Error("src/index.ts must export a default object with a fetch method.");
  }
  return handler;
}

type TextPart = { type: string; text?: string };

type JsonRpcReply = {
  result?: {
    content?: TextPart[];
    structuredContent?: unknown;
    isError?: boolean;
    tools?: Array<{ name: string; annotations?: Record<string, unknown> }>;
    resources?: Array<{ uri: string; name: string; description?: string; mimeType?: string }>;
    resourceTemplates?: Array<{ uriTemplate: string; name: string }>;
    prompts?: Array<{ name: string; description?: string; arguments?: Array<{ name: string; required?: boolean }> }>;
    messages?: Array<{ role: string; content: { type: string; text?: string } }>;
    description?: string;
    contents?: Array<{ uri: string; text?: string; mimeType?: string }>;
  };
  error?: { code: number; message: string; data?: { uri?: string } };
};

type NoteSummary = { id: string; title: string; excerpt: string; tags: string[]; updatedAt: string };
type Listed = { notes: NoteSummary[]; nextCursor: string | null; total: number };
type Created = { id: string; title: string; createdAt: string; updatedAt: string };
type WholeNote = { id: string; title: string; body: string; tags: string[]; createdAt: string; updatedAt: string };

async function rpc(payload: unknown): Promise<JsonRpcReply> {
  const response = await mainWorker().fetch(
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

async function callTool(name: string, args: Record<string, unknown>): Promise<JsonRpcReply> {
  return rpc({ jsonrpc: "2.0", id: nextId(), method: "tools/call", params: { name, arguments: args } });
}

let counter = 0;
function nextId(): number {
  counter += 1;
  return counter;
}

async function createNote(title: string, body = "Called Ali at Karachi Foods, wants a price list on Friday."): Promise<Created> {
  const reply = await callTool("create_note", { title, body, tags: ["karachi"] });
  expect(reply.error).toBeUndefined();
  return reply.result!.structuredContent as Created;
}

describe("notes tools", () => {
  it("saves a note and reads the whole note back", async () => {
    const created = await createNote("Karachi Foods price list");

    const reply = await callTool("get_note", { id: created.id });
    expect(reply.error).toBeUndefined();
    expect(reply.result?.isError).toBeUndefined();

    const note = reply.result!.structuredContent as WholeNote;
    expect(note.title).toBe("Karachi Foods price list");
    expect(note.body).toContain("price list on Friday");
    expect(note.tags).toEqual(["karachi"]);
  });

  it("lists summaries without the note body", async () => {
    await createNote("Summary shape check", "A body that must not appear in a list result.");

    const reply = await callTool("list_notes", { limit: 50 });
    const listed = reply.result!.structuredContent as Listed;

    expect(listed.notes.length).toBeGreaterThan(0);
    const summary = listed.notes.find((note) => note.title === "Summary shape check");
    expect(summary).toBeDefined();
    expect(summary).not.toHaveProperty("body");
    expect(summary!.excerpt).toContain("A body that must not appear");
  });

  it("pages through notes without repeating one", async () => {
    await createNote("Page test one");
    await createNote("Page test two");
    await createNote("Page test three");

    const first = (await callTool("list_notes", { limit: 2 })).result!.structuredContent as Listed;
    expect(first.notes).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();

    const second = (await callTool("list_notes", { limit: 2, cursor: first.nextCursor! })).result!
      .structuredContent as Listed;

    const firstIds = new Set(first.notes.map((note) => note.id));
    for (const note of second.notes) {
      expect(firstIds.has(note.id)).toBe(false);
    }
  });

  it("answers newest first by default and oldest first on request", async () => {
    const older = await createNote("Order test older");
    // Ids and timestamps have millisecond precision, so a short pause makes the
    // order unambiguous instead of leaving two notes in the same millisecond.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const newer = await createNote("Order test newer");

    const newest = (await callTool("list_notes", { limit: 50, sort: "newest" })).result!.structuredContent as Listed;
    const oldest = (await callTool("list_notes", { limit: 50, sort: "oldest" })).result!.structuredContent as Listed;

    const newestIds = newest.notes.map((note) => note.id);
    const oldestIds = oldest.notes.map((note) => note.id);
    expect(newestIds.indexOf(newer.id)).toBeGreaterThanOrEqual(0);
    expect(newestIds.indexOf(older.id)).toBeGreaterThanOrEqual(0);
    expect(newestIds.indexOf(newer.id)).toBeLessThan(newestIds.indexOf(older.id));
    expect(oldestIds.indexOf(older.id)).toBeLessThan(oldestIds.indexOf(newer.id));
  });

  it("returns a recoverable error for an id that matches no note", async () => {
    const reply = await callTool("get_note", { id: "20990101000000000-deadbeef" });

    expect(reply.error).toBeUndefined();
    expect(reply.result?.isError).toBe(true);
    const text = reply.result!.content![0].text!;
    expect(text).toContain("list_notes");
  });

  it("refuses an empty title before the handler runs", async () => {
    const reply = await callTool("create_note", { title: "   ", body: "Body is fine." });

    // The SDK checks the schema before our handler, so the bad call comes back
    // as a result the model can read and correct, never as a stored note.
    expect(reply.result?.isError).toBe(true);
    expect(reply.result!.content![0].text).toContain("Input validation error");

    const listed = (await callTool("list_notes", { limit: 50 })).result!.structuredContent as Listed;
    expect(listed.notes.some((note) => note.excerpt.includes("Body is fine."))).toBe(false);
  });

  it("refuses a sort value that is not in the enum", async () => {
    const reply = await callTool("list_notes", { sort: "recent" });

    expect(reply.result?.isError).toBe(true);
    // The message names the values that do work, which is what lets the model
    // retry correctly instead of inventing another guess.
    expect(reply.result!.content![0].text).toContain("newest");
    expect(reply.result!.content![0].text).toContain("oldest");
  });

  it("deletes a note and then reports it missing", async () => {
    const created = await createNote("Delete me");

    const deleted = await callTool("delete_note", { id: created.id });
    expect(deleted.result?.isError).toBeUndefined();
    expect((deleted.result!.structuredContent as { deleted: boolean }).deleted).toBe(true);

    const again = await callTool("get_note", { id: created.id });
    expect(again.result?.isError).toBe(true);
  });

  it("keeps concurrent creates apart", async () => {
    // Statelessness: twenty calls at once must each get their own note, because
    // they are answered from KV and not from one shared object.
    const titles = Array.from({ length: 20 }, (_, i) => `Concurrent note ${i + 1}`);
    const created = await Promise.all(titles.map((title) => createNote(title)));

    const uniqueIds = new Set(created.map((note) => note.id));
    expect(uniqueIds.size).toBe(titles.length);

    const listed = (await callTool("list_notes", { limit: 50, sort: "newest" })).result!.structuredContent as Listed;
    const listedTitles = new Set(listed.notes.map((note) => note.title));
    for (const title of titles) {
      expect(listedTitles.has(title)).toBe(true);
    }
  });

  it("tells hosts which tools only read and which one destroys data", async () => {
    const reply = await rpc({ jsonrpc: "2.0", id: nextId(), method: "tools/list", params: {} });
    const tools = reply.result!.tools!;
    const byName = new Map(tools.map((tool) => [tool.name, tool] as const));

    expect([...byName.keys()].sort()).toEqual(["create_note", "delete_note", "get_note", "list_notes"]);
    expect(byName.get("list_notes")!.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("get_note")!.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("create_note")!.annotations?.readOnlyHint).toBe(false);
    expect(byName.get("delete_note")!.annotations?.destructiveHint).toBe(true);
  });
});

describe("resources and prompts", () => {
  it("lists note://{id} as a resource template", async () => {
    const reply = await rpc({ jsonrpc: "2.0", id: nextId(), method: "resources/templates/list", params: {} });
    expect(reply.error).toBeUndefined();
    expect(reply.result!.resourceTemplates!.map((template) => template.uriTemplate)).toContain("note://{id}");
  });

  it("publishes each note as a resource with its URI, title and excerpt", async () => {
    const created = await createNote("Resource on the shelf", "Pick this up when the buyer calls.");

    const reply = await rpc({ jsonrpc: "2.0", id: nextId(), method: "resources/list", params: {} });
    expect(reply.error).toBeUndefined();

    const resource = reply.result!.resources!.find((entry) => entry.uri === `note://${created.id}`);
    expect(resource).toBeDefined();
    expect(resource!.name).toBe("Resource on the shelf");
    expect(resource!.description).toContain("Pick this up");
    expect(resource!.mimeType).toBe("text/plain");
  });

  it("reads a note's text back from its resource URI", async () => {
    const created = await createNote("Read me as a resource", "The whole body, including the price list.");

    const reply = await rpc({
      jsonrpc: "2.0",
      id: nextId(),
      method: "resources/read",
      params: { uri: `note://${created.id}` },
    });
    expect(reply.error).toBeUndefined();
    expect(reply.result!.contents![0].uri).toBe(`note://${created.id}`);
    expect(reply.result!.contents![0].text).toContain("Read me as a resource");
    expect(reply.result!.contents![0].text).toContain("The whole body");
  });

  it("answers a resource URI for a missing note as resource-not-found", async () => {
    const uri = "note://20990101000000000-deadbeef";
    const reply = await rpc({ jsonrpc: "2.0", id: nextId(), method: "resources/read", params: { uri } });

    expect(reply.error).toBeDefined();
    expect(reply.error!.message).toContain(uri);
  });

  it("offers summarize_notes with an optional tag", async () => {
    const reply = await rpc({ jsonrpc: "2.0", id: nextId(), method: "prompts/list", params: {} });
    const prompt = reply.result!.prompts!.find((entry) => entry.name === "summarize_notes");
    expect(prompt).toBeDefined();
    const tag = prompt!.arguments!.find((argument) => argument.name === "tag");
    expect(tag).toBeDefined();
    expect(tag!.required).toBeFalsy();
  });

  it("renders summarize_notes with and without a tag", async () => {
    const withoutTag = await rpc({
      jsonrpc: "2.0",
      id: nextId(),
      method: "prompts/get",
      params: { name: "summarize_notes", arguments: {} },
    });
    const withoutText = withoutTag.result!.messages![0].content.text!;
    expect(withoutText).toContain("list_notes");
    expect(withoutText).toContain("note://");

    const withTag = await rpc({
      jsonrpc: "2.0",
      id: nextId(),
      method: "prompts/get",
      params: { name: "summarize_notes", arguments: { tag: "karachi" } },
    });
    const withText = withTag.result!.messages![0].content.text!;
    expect(withText).toContain('"karachi"');
    expect(withText).not.toBe(withoutText);
  });
});

it("rejects fractional and unbounded list pages at the MCP boundary", async () => {
  for (const limit of [0, 1.5, 10000]) {
    const reply = await callTool("list_notes", { limit });
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.structuredContent).toBeUndefined();
  }
});
