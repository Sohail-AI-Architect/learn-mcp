import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// Created once at module level. The factory runs for each request, so the
// McpServer and its tools are rebuilt per request and nothing request-specific
// is kept in module scope.
const mcpHandler = createMcpHandler(() => createServer(notesChanged));

// The change-event bus belongs to the handler, not to the per-request
// McpServer, so the notification is published here. Declared as a function so
// the factory above can name it; it only runs once a request arrives, long after
// mcpHandler has been assigned.
function notesChanged(): void {
  mcpHandler.notify.resourcesChanged();
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> | Response {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") {
      return mcpHandler(request, env, ctx);
    }
    return new Response("Not found", { status: 404 });
  },
};
