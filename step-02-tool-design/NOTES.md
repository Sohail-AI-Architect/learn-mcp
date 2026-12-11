https://learn-mcp-step-02.raziasohail1987.workers.dev/mcp

# Step 02 notes

## What this server is

- Worker `learn-mcp-step-02`, one MCP endpoint at `/mcp`, Streamable HTTP, no auth yet.
- Four notes tools replace the Step 01 demo tools. The notes live in Workers KV under the binding
  `NOTES` (namespace `learn-mcp-step-02-notes`), one key per note: `note:<id>`.
- `list_notes` takes `limit` (1 to 50, default 20), an optional `cursor`, and `sort` as an enum of
  `newest` or `oldest`. It returns a page of summaries with `nextCursor` and `total`, and never
  returns note bodies.
- `get_note` takes an `id` and returns the whole note: title, body, tags and timestamps.
- `create_note` takes a `title` (1 to 120 characters), a `body` (1 to 5000) and up to 10 tags of 24
  characters each. It always makes a new note.
- `delete_note` takes an `id` and returns what it removed.
- Every tool returns `structuredContent` that matches an output schema, plus a short text summary.
- Annotations: `list_notes` and `get_note` are `readOnlyHint: true`; `create_note` is
  `readOnlyHint: false`; `delete_note` adds `destructiveHint: true`. Claude's connector page lists
  them as "Read-only tools" and "Write/delete tools", which is the annotation doing its job.
- Nothing is kept in module scope. `createMcpHandler` is created once with a factory that builds a
  fresh `McpServer` per request, and every call reads KV. A module-level `Map` would lose notes the
  moment a different copy of the Worker answered the next call.
- Failures are results, not throws: a missing id returns `isError: true` with "No note has the id
  ... Call `list_notes` to find the right id". A schema violation is refused before the handler runs
  and the message names the values that work, for example `sort: "recent"` comes back with
  `expected one of "newest"|"oldest"`.
- `examples/bad-list-notes.ts` holds a deliberately bad `notes` tool (vague name, free-text
  arguments, no description, throws `ERR_NOTES`) and is never imported or deployed.
  `examples/tool-design-comparison.md` explains why the good version gets called correctly more
  often.

## Run, test and deploy

```bash
cd step-02-tool-design
npm install
npx wrangler kv namespace create learn-mcp-step-02-notes   # prints the id for wrangler.jsonc
npm run dev      # local Worker on http://localhost:8787/mcp
npm test         # 10 Vitest tests, in the Workers runtime
npm run typecheck
npm run deploy   # publishes learn-mcp-step-02
```

To inspect it locally, point the MCP Inspector at `http://localhost:8787/mcp`.

## What I checked against the deployed server

- `tools/list` returns exactly four tools: `list_notes`, `get_note`, `create_note`, `delete_note`.
- Claude's connector page classifies `list_notes` and `get_note` as read-only, and `create_note` and
  `delete_note` as write/delete.
- `create_note` then `get_note` returns the saved note with its body and tags.
- `list_notes` returns `total` and summaries with `excerpt`, and no `body` field.
- `get_note` with an unknown id returns `isError: true` and a message naming `list_notes`.
- `list_notes` with `sort: "recent"` is refused, and the message names `newest` and `oldest`.
- `delete_note` removes the note, and a second `get_note` on that id then reports it missing.
- `npm test` passes 10 of 10, including paging without repeats, ordering, concurrent creates staying
  apart, and the annotation list.

## Tool selection in Claude and ChatGPT

Five prompts worded as a sales rep would say them, with no tool named:

1. "What notes do I have so far?"
2. "Add a note: called Ali at Karachi Foods, he wants the price list by Friday."
3. "Show me everything in the note about Ali at Karachi Foods."
4. "Delete that Karachi Foods note, I wrote it twice."
5. "Do I have any notes about Latif Traders?"

- **Claude** chose `create_note` for 2, then chained `list_notes` and `get_note` for 3 (the trace
  shows "Listed ... notes" then "Read ... one note" with the real id), `list_notes` for 5, and for 4
  it listed first, found only one matching note, and asked before deleting instead of deleting
  blindly. Deleting after my "yes" worked and said it cannot be restored.
- **ChatGPT** chose the same tools: it asked to "Create a new sales account note" for 2, showed
  "Reading Account Note Details" for 3, answered "no notes about Latif Traders" from a list call for
  5, and asked to "Permanently delete an account note identified by its note ID" for 4.
- Screenshots are `claude.png` and `chatgpt.png` in this folder.

## Practice

Practice: 1 B, 2 A, 3 C, 4 D, 5 A, 6 B, 7 D, 8 A, 9 C, 10 D, 11 A, 12 C, 13 D, 14 C, 15 B

## Reflection

> Draft — rewrite these three lines in your own words before you commit.

- What I learned: a tool is its name, description and schema, and those three decide whether the
  model calls it correctly. Returning short summaries with a cursor instead of every note's full
  text is what keeps a long conversation usable.
- What was hard and how I got past it: working out that invalid arguments come back as an `isError`
  result naming the allowed values, not as a protocol error, so the tests had to assert the real
  behaviour rather than what I assumed.
- What I will learn next: resources and prompts, the two MCP primitives this server has not used
  yet (Step 03), and how to keep a server's data scoped to one company before it holds real client
  records.
