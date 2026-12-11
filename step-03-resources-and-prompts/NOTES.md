https://learn-mcp-step-03.raziasohail1987.workers.dev/mcp

# Step 03 notes

## What this server is

- Worker `learn-mcp-step-03`, one MCP endpoint at `/mcp`, Streamable HTTP, no auth yet.
- The four notes tools from Step 02 stay: `list_notes`, `get_note`, `create_note`, `delete_note`.
- Each note is now also a resource: the template `note://{id}` (identifier "note") is listed by
  `resources/templates/list`, its resources are listed by `resources/list` (uri `note://<id>`,
  name/title the note's title, description the excerpt, mimeType `text/plain`), and
  `resources/read` on `note://<id>` returns the note's plain text: the title with its
  last-changed stamp and tags, then a blank line and the body.
- Note ids are URL-safe, so `note://<id>` reads back exactly the URI that was listed.
- `resources/list` returns all note summaries in one unpaged result: the SDK's
  `resources/list` for templates ignores the client's cursor, so there is no page to follow here.
- One new prompt: `summarize_notes`, with an optional `tag` argument. `prompts/get` returns
  messages that tell the model to use `list_notes` first and then `get_note` or the
  `note://` resources; with a `tag`, the message says to include only the notes whose
  tags contain that tag.
- `create_note` and `delete_note` now also publish `notifications/resources/list_changed`
  through the handler's notify controls, so clients with an open `subscriptions/listen`
  stream are told the resource list changed.

## Run, test and deploy

```bash
cd step-03-resources-and-prompts
npm install
npm run dev      # local Worker (cf dev)
npm test         # 16 Vitest tests, in the Workers runtime
npm run typecheck
npm run deploy   # publishes learn-mcp-step-03
```

## What I checked against the deployed server

- The live `/mcp` URL is `https://learn-mcp-step-03.raziasohail1987.workers.dev/mcp`.
- `tools/list` returns the four notes tools: `list_notes`, `get_note`, `create_note`, `delete_note`.
- `resources/templates/list` lists the `note://{id}` template (identifier "note", title "Account notes", mimeType `text/plain`).
- After creating a sample note ("Live verification sample", tags `karachi`), `resources/list` lists its resource at `note://<id>` with name/title the note's title, description the excerpt, and mimeType `text/plain`.
- `resources/read` on that uri returns the note's plain text: the title with its last-changed stamp and tags, then a blank line and the body.
- `prompts/list` lists `summarize_notes` with one optional argument, `tag`; `prompts/get` without a tag says "Summarize all of my account notes...", and with `tag: "karachi"` it says 'Summarize my account notes tagged "karachi"...' and adds the instruction to include only the notes whose tags contain "karachi".
- A live `subscriptions/listen` stream (opt-in `resourcesListChanged`) received the ack and, while open, a `notifications/resources/list_changed` for a created note and for its deletion.
- A temporary "Notify test" note was created and deleted during that check; one clean sample note ("Live verification sample") remains in the live KV.
- claude.ai: connected the `learn-mcp-step-03` custom connector (after removing the Step 02 one, because the free plan allows only one), opened a chat, asked to run `summarize_notes` with `tag: "karachi"` and attach the "Live verification sample" note. Claude used the connector, read the note as a resource, and summarized the Karachi-tagged notes.
- chatgpt.com: added the custom MCP server `learn-mcp-step-03` (name, URL, no authentication, consent), connected it, opened a chat, asked to summarize with tag `karachi` and read the note. ChatGPT found the one Karachi-tagged note and read the resource.
- Screenshots: `claude.png` and `chatgpt.png` are saved in the step folder.

## The list-changed notification

The server publishes the notification through the handler's notify controls
(`mcpHandler.notify.resourcesChanged()`), not through `McpServer.sendResourceListChanged()`.
The per-request `McpServer` has no connection of its own, so that method would publish to
nobody. The handler owns an in-process event bus, and only a client that has opened a
`subscriptions/listen` stream on that same handler (the same isolate in a Worker) is
subscribed to it. Such a stream opts in to `resourcesListChanged`, and the notification
arrives on that stream. A client without an open stream never sees it, and that is fine for
this step: KV is the source of truth, a client that misses the notification can re-list
with `resources/list` when it opens its resource attach menu or reconnects, and
`resources/read` always re-reads KV, so a stale list never yields wrong data.

## Prompts vs skills

A prompt is a named message template with arguments that a person chooses to run: the user
picks it (often from a menu), and `prompts/get` returns the rendered messages.
`summarize_notes` is a prompt because a person picks it for the weekly summary, not
because the model decided one was needed.

A skill (step 10) is packaged know-how: instructions plus optional files that the model
loads on demand, after the client asks the user to approve it. Who picks: the user for a
prompt; the model for a skill. When it loads: immediately when the user picks a prompt;
when the model decides the task needs the skill. A skill works better across clients
because it is served by the same MCP server like any other surface (skills/list,
skills/get), so every connected client gets it, while a prompt depends on each host
showing its prompt menu.

## Tool, resource or prompt?

- Tools: `list_notes`, `get_note`, `create_note`, `delete_note`. The model decides to
  call them, because each takes arguments the model chooses and does work (list, read,
  create, delete).
- Resources: each note at `note://{id}`. The app or the user decides to attach, because
  the data has a fixed address and the host decides when to read it.
- Prompt: `summarize_notes`. The user decides to pick it, because it is a ready-made
  template, not an action.

Suggest: add a tool for keyword search ("find notes mentioning X") because search is an
action the model takes with an argument it chooses, not a fixed address.

## Practice

Practice: 1 D, 2 A, 3 B, 4 C, 5 D, 6 A, 7 B, 8 C, 9 D, 10 B, 11 C, 12 B, 13 A, 14 D, 15 A

## Reflection

- What I learned: each MCP primitive is controlled by a different party — the model picks tools, the app or user attaches resources, and the user picks prompts — and this server now exposes the same notes as tools, as `note://{id}` resources, and as the `summarize_notes` prompt.
- What was hard and how I got past it: I had to read the SDK's behaviour before wiring the change notification (the per-request `McpServer` has no connection, so `sendResourceListChanged()` publishes to nobody, and the real seam is the handler's notify controls), and the Workers runtime refuses to let a test read a live `subscriptions/listen` stream, so I verified the notification with the two-curl demo instead.
- What I will learn next: how to serve skills over MCP (step 10) and how to scope resources and skills to a company (multi-tenancy) before the step 5 database moves the business data.
