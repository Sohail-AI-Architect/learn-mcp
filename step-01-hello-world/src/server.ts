import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Builds a fresh McpServer for every request. Nothing here is kept in module
// scope, so no request can see another request's state (AGENTS.md: Never keep
// data in a Worker's memory between requests).
export function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

  server.registerTool(
    "greet",
    {
      description:
        "Return a friendly greeting for the given name. Use this when the user asks to say hello to someone.",
      inputSchema: z.object({
        name: z.string().trim().min(1).max(80).describe("The name of the person to greet."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => {
      const message = `Hello, ${name}! Welcome to Stockroom.`;
      return {
        content: [{ type: "text", text: message }],
        structuredContent: { message },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      description:
        "Return the current date and time. Pass an optional IANA timezone such as 'Asia/Karachi' or 'America/New_York'; leave it out for UTC.",
      inputSchema: z.object({
        timezone: z
          .string()
          .max(64)
          .optional()
          .describe("An IANA timezone name, for example 'Asia/Karachi'. Defaults to UTC."),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      const now = new Date();
      let formatted: string;
      try {
        // Intl throws a RangeError for unknown timezone names, so bad input becomes a
        // clear, recoverable tool error instead of an opaque crash.
        formatted = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(now);
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown timezone "${zone}". Use an IANA name such as "UTC" or "Asia/Karachi".`,
            },
          ],
        };
      }
      return {
        content: [{ type: "text", text: `${formatted} (${zone})` }],
        structuredContent: { iso: now.toISOString(), timezone: zone, formatted },
      };
    },
  );

  return server;
}
