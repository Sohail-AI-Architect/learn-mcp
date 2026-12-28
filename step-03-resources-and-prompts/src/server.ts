import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { z } from "zod";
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
 * Builds a fresh McpServer for every request. The tools and their schemas are
 * registered here, but no request data is kept in module scope: the notes are
 * read from KV on each call (AGENTS.md: never keep data in a Worker's memory
 * between requests).
 *
 * `onNotesChanged` publishes through the handler's subscription bus, which is
 * the only thing that reaches an open `subscriptions/listen` stream: this
 * per-request server has no connection of its own.
 */
export function createServer(onNotesChanged: () => void = () => {}): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-03", version: "0.1.0" });

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "Show the sales rep's account notes as short summaries, newest first by default, each with an id. " +
        "Use this when the user asks what notes they have, wants to scan or search their notes, or needs the id of a note before reading or deleting it. " +
        "It returns no note bodies: call get_note with an id for the full text.",
      inputSchema: z.object({
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(20)
          .describe("How many summaries to return, from 1 to 50. Defaults to 20."),
        cursor: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe("The nextCursor value from a previous list_notes result, to read the following page. Leave it out for the first page."),
        sort: z
          .enum(["newest", "oldest"])
          .default("newest")
          .describe("Order by when each note last changed: newest first (the default), or oldest first."),
      }),
      outputSchema: z.object({
        notes: z.array(noteSummarySchema),
        nextCursor: z.string().nullable(),
        total: z.number().int(),
      }),
      // Reading a list changes nothing, so hosts may call it without asking.
      annotations: { readOnlyHint: true },
    },
    async ({ limit, cursor, sort }) => {
      try {
        const result = await listNotes({ limit, cursor, sort });
        const order = sort === "newest" ? "newest first" : "oldest first";
        const text =
          result.notes.length === 0
            ? "No notes yet. Create one with create_note."
            : `${result.notes.length} of ${result.total} notes, ${order}. Call get_note with an id to read one in full.` +
              (result.nextCursor ? " Pass nextCursor to list_notes to see the next page." : "");
        return {
          content: [{ type: "text", text }],
          structuredContent: result,
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Read one note",
      description:
        "Read one account note in full, including its body and tags, using the id that list_notes returned. " +
        "Use this when the user asks to read, open or show a particular note, or asks what a specific note says.",
      inputSchema: z.object({
        id: z.string().min(1).max(200).describe("The note's id, exactly as list_notes returned it."),
      }),
      outputSchema: noteSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      try {
        const note = await getNote(id);
        return {
          content: [
            {
              type: "text",
              text: `"${note.title}" (last changed ${note.updatedAt}${note.tags.length > 0 ? `; tags: ${note.tags.join(", ")}` : ""})\n\n${note.body}`,
            },
          ],
          structuredContent: note,
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Save a new account note for the sales rep, such as a call summary, a price request or a follow-up. " +
        "Use this when the user asks to add, write, save or record a note. A title and a body are required; tags are optional. " +
        "It always makes a new note, so check list_notes first when the user may mean an existing one.",
      inputSchema: z.object({
        title: z
          .string()
          .trim()
          .min(1)
          .max(MAX_TITLE_LENGTH)
          .describe("A short heading, for example the customer and the subject. Up to 120 characters."),
        body: z
          .string()
          .trim()
          .min(1)
          .max(MAX_BODY_LENGTH)
          .describe("The note itself, in the user's own words. Up to 5000 characters."),
        tags: z
          .array(z.string().trim().min(1).max(MAX_TAG_LENGTH))
          .max(MAX_TAGS)
          .default([])
          .describe("Optional labels for finding the note later, such as a customer or a topic. Up to 10 tags of 24 characters each."),
      }),
      outputSchema: z.object({
        id: z.string(),
        title: z.string(),
        createdAt: z.string(),
        updatedAt: z.string(),
      }),
      // It writes one new record but overwrites nothing, so a host can treat a
      // repeat as a second note rather than as a safe retry.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ title, body, tags }) => {
      try {
        const note = await createNote({ title, body, tags });
        // The set of attachable resources changed. Publish before returning so a
        // client that re-lists on the notification sees the new note.
        onNotesChanged();
        return {
          content: [{ type: "text", text: `Saved note "${note.title}" with id ${note.id}.` }],
          structuredContent: {
            id: note.id,
            title: note.title,
            createdAt: note.createdAt,
            updatedAt: note.updatedAt,
          },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one account note by its id. " +
        "Use this only when the user clearly asks to delete or remove an existing note, and confirm which note they mean first: deletion cannot be undone. " +
        "Call list_notes to find the id, and get_note to check the note is the right one.",
      inputSchema: z.object({
        id: z.string().min(1).max(200).describe("The id of the note to delete, exactly as list_notes returned it."),
      }),
      outputSchema: z.object({
        id: z.string(),
        title: z.string(),
        deleted: z.boolean(),
      }),
      // destructiveHint tells the host this removes data, so it can ask the user
      // before the call rather than after.
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async ({ id }) => {
      try {
        const note = await deleteNote(id);
        // A resource the client could attach has gone away.
        onNotesChanged();
        return {
          content: [{ type: "text", text: `Deleted the note "${note.title}" (${note.id}). It cannot be restored.` }],
          structuredContent: { id: note.id, title: note.title, deleted: true },
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  const noteTemplate = new ResourceTemplate("note://{id}", {
    // The SDK merges this list into resources/list, so a host can offer the
    // notes for attaching without the user knowing an id first.
    list: async () => {
      const notes = await listAllNoteSummaries();
      return {
        resources: notes.map((note) => ({
          uri: `note://${note.id}`,
          name: note.title,
          title: note.title,
          description: note.excerpt,
          mimeType: "text/plain",
        })),
      };
    },
  });

  server.registerResource(
    "note",
    noteTemplate,
    {
      title: "Account notes",
      description: "One resource per note. Note ids are URL-safe, so note://<id> reads back exactly the URI the client listed.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      // A template variable can repeat (?id=a&id=b); one note id is expected.
      const noteId = Array.isArray(id) ? id[0] : id;
      try {
        const note = await getNote(noteId);
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/plain",
              text: `"${note.title}" (last changed ${note.updatedAt}${note.tags.length > 0 ? `; tags: ${note.tags.join(", ")}` : ""})\n\n${note.body}`,
            },
          ],
        };
      } catch (error) {
        if (error instanceof NoteNotFoundError) {
          // The spec's resource-not-found error (-32602 with data.uri), so a
          // client can tell a stale id from a server fault and refresh its list.
          throw new ResourceNotFoundError(uri.href);
        }
        throw error;
      }
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize notes",
      description:
        "Give the rep a short summary of their notes, grouped by customer with follow-ups at the end, optionally only the notes carrying one tag. The model reads the notes itself, through the notes tools or their note:// resources.",
      argsSchema: z.object({
        tag: z
          .string()
          .trim()
          .min(1)
          .max(MAX_TAG_LENGTH)
          .optional()
          .describe('Only include notes that carry this tag, for example "karachi". Leave it out to summarize every note.'),
      }),
    },
    ({ tag }) => {
      const scope = tag === undefined ? "all of my account notes" : `my account notes tagged "${tag}"`;
      return {
        description: `Summarize ${scope}`,
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text:
                `Summarize ${scope}. ` +
                "Use list_notes first to see the summaries and ids, then read the notes that matter with get_note or by reading their note:// resource. " +
                (tag === undefined ? "" : `Only include notes whose tags contain "${tag}", and tell me if none do. `) +
                "Group what you find by customer, then finish with a short list of follow-ups and anything that looks overdue.",
            },
          },
        ],
      };
    },
  );

  return server;
}

/**
 * Turns a thrown problem into a result the model can act on. A tool error is
 * ordinary content with `isError: true`, not a crash and not a transport
 * failure, so the model reads the sentence and tries the right next step.
 */
function failure(error: unknown) {
  if (error instanceof NoteNotFoundError || error instanceof InvalidCursorError) {
    return {
      isError: true as const,
      content: [{ type: "text" as const, text: error.message }],
    };
  }
  const message = "The service is temporarily unavailable. Retry the request.";
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: `The notes store failed: ${message}` }],
  };
}
