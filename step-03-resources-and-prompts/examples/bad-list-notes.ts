import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * A deliberately badly designed version of the notes tool, kept beside the real
 * one so the difference is easy to see. Nothing imports this file: it is never
 * deployed, but CI does type-check this counterexample.
 *
 * Compare it with `list_notes` in src/server.ts. The comparison is written up in
 * examples/tool-design-comparison.md.
 */
export function registerBadNotesTool(server: McpServer): void {
  server.registerTool(
    // 1. "notes" is not what a user says, and it does not say what the tool does.
    "notes",
    {
      // 2. No description at all: the model has nothing but the name to go on.
      inputSchema: z.object({
        // 3. Free text where the code expects a number, so every call may fail.
        limit: z.string(),
        // 4. A free-text sort, so "recent", "newest first" and "date-desc" all
        //    arrive and only one of them works.
        sort: z.string(),
      }),
    },
    async ({ limit, sort }) => {
      // 5. It returns every note ever written, bodies included, so one call can
      //    fill the model's context and push out the conversation.
      const all = await fetchAllNotes();

      // 6. A throw with no explanation: the model cannot tell a wrong argument
      //    from a server outage, so it tells the user the service is broken.
      if (!all) {
        throw new Error("ERR_NOTES");
      }

      // 7. JSON in a text part, with no structured content, so a widget has to
      //    parse prose and the model gets no readable summary.
      return { content: [{ type: "text", text: JSON.stringify({ all, limit, sort }) }] };
    },
  );
}

/** Stands in for a store call, so the example stays readable. */
async function fetchAllNotes(): Promise<unknown[] | null> {
  return [];
}
