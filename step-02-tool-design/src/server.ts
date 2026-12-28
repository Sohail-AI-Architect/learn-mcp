import { McpServer } from "@modelcontextprotocol/server";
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
  listNotes,
  noteSchema,
  noteSummarySchema,
} from "./notes";

/**
 * Builds a fresh McpServer for every request. The tools and their schemas are
 * registered here, but no request data is kept in module scope: the notes are
 * read from KV on each call (AGENTS.md: never keep data in a Worker's memory
 * between requests).
 */
export function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "0.1.0" });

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
        return {
          content: [{ type: "text", text: `Deleted the note "${note.title}" (${note.id}). It cannot be restored.` }],
          structuredContent: { id: note.id, title: note.title, deleted: true },
        };
      } catch (error) {
        return failure(error);
      }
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
