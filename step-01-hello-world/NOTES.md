https://learn-mcp-step-01.raziasohail1987.workers.dev/mcp

https://learn-mcp-step-01.raziasohail1987.workers.dev/mcp

## What this server is

- Worker `learn-mcp-step-01`, one MCP endpoint at `/mcp`, Streamable HTTP, no auth yet.
- `greet` takes a required `name` (1 to 80 characters) and returns a greeting as both text and
  `structuredContent.message`.
- `get_time` takes an optional IANA `timezone` (up to 64 characters, UTC by default) and returns
  `iso`, `timezone` and `formatted`. An unknown zone is not thrown: the tool returns
  `isError: true` with a message that says which names to use.
- Both tools are annotated `readOnlyHint: true`, because neither changes anything.
- `createMcpHandler` is created once at module level with a factory that builds a fresh
  `McpServer` for every request, so no request data is kept in module scope.

## Run, test and deploy

```bash
cd step-01-hello-world
npm install
npm run dev      # local Worker on http://localhost:8787/mcp
npm test         # Vitest statelessness test, in the Workers runtime
npm run typecheck
npm run deploy   # publishes learn-mcp-step-01
```

To inspect it locally, point the MCP Inspector at `http://localhost:8787/mcp`.

## What I checked against the deployed server

- `GET /` returns `404 Not found`, which is intended: only `/mcp` is served.
- `tools/list` returns exactly two tools, `greet` and `get_time`, with the schemas above.
- `tools/call` on `greet` with `Razia` returns `Hello, Razia! Welcome to Stockroom.`
- `tools/call` on `get_time` with `Asia/Karachi` returns the local time, the zone and an ISO timestamp.
- `tools/call` on `get_time` with `Not/AZone` returns `isError: true` and a recoverable message.
- `server/discover` answers `-32601 Method not found`. This comes from `createMcpHandler`, not from
  the tools, and clients still list and call the tools over the 2026-07-28 revision.

## Practice

Practice: 1 B, 2 D, 3 A, 4 C, 5 A, 6 C, 7 B, 8 D, 9 B, 10 C, 11 D, 12 C, 13 A, 14 A, 15 D

## Reflection

> Draft — rewrite these three lines in your own words before you commit.

- What I learned: how a remote MCP server is put together: one handler, a fresh server per request,
  and tools described by a name, a description and a Zod schema.
- What was hard and how I got past it: getting the environment ready (Node and Wrangler versions)
  took longer than the code, so I verified each command's output before moving on.
- What I will learn next: how to design tools a model picks correctly, and why state belongs in a
  store such as Workers KV rather than in the Worker's memory (Step 02).
