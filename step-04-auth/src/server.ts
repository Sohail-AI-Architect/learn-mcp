import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getContext } from "./context";
import { isForbidden, requireRole } from "./identity";
import {
  InvalidCursorError,
  MAX_BODY_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  MAX_TITLE_LENGTH,
  NoteNotFoundError,
  createNote,
  deleteNote,
  getNote,
  listAllNoteSummaries,
  listNotes,
  noteSchema,
  noteSummarySchema,
} from "./notes";

/**
 * Builds a fresh McpServer per request. Identity and KV come from the
 * per-request context set by the authenticated /mcp handler (never from tool
 * arguments, never from module scope).
 */
export function createServer(onNotesChanged: () => void = () => {}): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-04", version: "0.1.0" });

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "Show YOUR account notes as short summaries, newest first by default. " +
        "Notes are private to you within your company. Use this to scan notes or find an id before reading or deleting one. " +
        "Returns no bodies; call get_note for the full text.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20).describe("How many summaries to return (1-50). Defaults to 20."),
        cursor: z.string().min(1).max(200).optional().describe("nextCursor from a previous list_notes result. Omit for the first page."),
        sort: z.enum(["newest", "oldest"]).default("newest").describe("Order by last change: newest (default) or oldest."),
      }),
      outputSchema: z.object({ notes: z.array(noteSummarySchema), nextCursor: z.string().nullable(), total: z.number().int() }),
      annotations: { readOnlyHint: true },
    },
    async ({ limit, cursor, sort }) => {
      try {
        const { identity, kv } = getContext();
        const result = await listNotes(kv, identity, { limit, cursor, sort });
        // The text carries the summaries too: hosts such as Claude show the
        // model only the text content, not structuredContent, so a count-only
        // summary would hide the very notes the tool exists to list.
        const lines = result.notes.map((note) =>
          `- ${note.id} — "${note.title}"` +
          (note.tags.length ? ` [${note.tags.join(", ")}]` : "") +
          ` (updated ${note.updatedAt})`,
        );
        const text = result.notes.length === 0
          ? "No notes yet. Create one with create_note."
          : `${result.notes.length} of ${result.total} notes (${sort === "oldest" ? "oldest" : "newest"} first):\n${lines.join("\n")}\n` +
            "Call get_note with an id to read one in full." +
            (result.nextCursor ? " Pass nextCursor to see the next page." : "");
        return { content: [{ type: "text", text }], structuredContent: result };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Read one note",
      description:
        "Read one of YOUR account notes in full by its id (from list_notes). " +
        "Notes are private to you; you cannot read another user's notes.",
      inputSchema: z.object({ id: z.string().min(1).max(200).describe("The note id, exactly as list_notes returned it.") }),
      outputSchema: noteSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      try {
        const { identity, kv } = getContext();
        const note = await getNote(kv, identity, id);
        return {
          content: [{ type: "text", text: `"${note.title}" (last changed ${note.updatedAt}${note.tags.length ? `; tags: ${note.tags.join(", ")}` : ""})\n\n${note.body}` }],
          structuredContent: note,
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Save a new private account note (yours, within your company). " +
        "Use this to record a call summary, price request or follow-up. A title and body are required; tags optional.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(MAX_TITLE_LENGTH).describe("A short heading (up to 120 characters)."),
        body: z.string().trim().min(1).max(MAX_BODY_LENGTH).describe("The note body (up to 5000 characters)."),
        tags: z.array(z.string().trim().min(1).max(MAX_TAG_LENGTH)).max(MAX_TAGS).default([]).describe("Optional labels (up to 10)."),
      }),
      outputSchema: z.object({ id: z.string(), title: z.string(), createdAt: z.string(), updatedAt: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ title, body, tags }) => {
      try {
        const { identity, kv } = getContext();
        const note = await createNote(kv, identity, { title, body, tags });
        onNotesChanged();
        return { content: [{ type: "text", text: `Saved note "${note.title}" with id ${note.id}.` }], structuredContent: { id: note.id, title: note.title, createdAt: note.createdAt, updatedAt: note.updatedAt } };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one of YOUR notes by id. Only use when the user clearly asks to delete it. Cannot be undone.",
      inputSchema: z.object({ id: z.string().min(1).max(200).describe("The id of the note to delete.") }),
      outputSchema: z.object({ id: z.string(), title: z.string(), deleted: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async ({ id }) => {
      try {
        const { identity, kv } = getContext();
        const note = await deleteNote(kv, identity, id);
        onNotesChanged();
        return { content: [{ type: "text", text: `Deleted the note "${note.title}" (${note.id}). It cannot be restored.` }], structuredContent: { id: note.id, title: note.title, deleted: true } };
      } catch (error) { return failure(error); }
    },
  );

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
        // Same reason as list_notes: put the entries in the text so a host that
        // shows only text content can name the people in the company.
        const lines = members.map(
          (m) => `- ${m.name ?? "(no name)"} <${m.email ?? "no email"}> — ${m.role}`,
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

  const noteTemplate = new ResourceTemplate("note://{id}", {
    list: async () => {
      const { identity, kv } = getContext();
      const notes = await listAllNoteSummaries(kv, identity);
      return { resources: notes.map((note) => ({ uri: `note://${note.id}`, name: note.title, title: note.title, description: note.excerpt, mimeType: "text/plain" })) };
    },
  });

  server.registerResource(
    "note",
    noteTemplate,
    { title: "Account notes", description: "Your own notes. Each note://{id} reads one note.", mimeType: "text/plain" },
    async (uri, { id }) => {
      const noteId = Array.isArray(id) ? id[0] : id;
      try {
        const { identity, kv } = getContext();
        const note = await getNote(kv, identity, noteId);
        return { contents: [{ uri: uri.href, mimeType: "text/plain", text: `"${note.title}" (last changed ${note.updatedAt}${note.tags.length ? `; tags: ${note.tags.join(", ")}` : ""})\n\n${note.body}` }] };
      } catch (error) {
        if (error instanceof NoteNotFoundError) throw new ResourceNotFoundError(uri.href);
        throw error;
      }
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize notes",
      description: "Summarize your notes, grouped by customer with follow-ups. Optionally filter by tag.",
      argsSchema: z.object({ tag: z.string().trim().min(1).max(MAX_TAG_LENGTH).optional().describe("Only include notes carrying this tag. Omit for all notes.") }),
    },
    ({ tag }) => {
      const scope = tag === undefined ? "all of my account notes" : `my account notes tagged "${tag}"`;
      return {
        description: `Summarize ${scope}`,
        messages: [{ role: "user" as const, content: { type: "text" as const, text: `Summarize ${scope}. Use list_notes first, then read the notes that matter with get_note or their note:// resource. ${tag ? `Only include notes whose tags contain "${tag}". ` : ""}Group by customer, then list follow-ups and anything overdue.` } }],
      };
    },
  );

  return server;
}

// --- DB accessor for the admin tool (set per request alongside the context) ---
import { AsyncLocalStorage } from "node:async_hooks";
const dbStorage = new AsyncLocalStorage<D1Database>();
export function runWithDb<T>(db: D1Database, fn: () => T): T { return dbStorage.run(db, fn); }
function getDb(): D1Database {
  const db = dbStorage.getStore();
  if (!db) throw new Error("Database not available in this request context.");
  return db;
}

function failure(error: unknown) {
  if (isForbidden(error)) {
    return { isError: true as const, content: [{ type: "text" as const, text: (error as Error).message }] };
  }
  if (error instanceof NoteNotFoundError || error instanceof InvalidCursorError) {
    return { isError: true as const, content: [{ type: "text" as const, text: error.message }] };
  }
  const message = "The service is temporarily unavailable. Retry the request.";
  return { isError: true as const, content: [{ type: "text" as const, text: `The notes store failed: ${message}` }] };
}
