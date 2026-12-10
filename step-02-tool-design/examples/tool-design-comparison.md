# Bad tool design vs good tool design

`examples/bad-list-notes.ts` holds a deliberately bad version of the notes tool.
`src/server.ts` holds the real `list_notes`. This page compares them, because the
model never reads our code: it chooses between tools using only a name, a
description and a schema, so those three things *are* the product.

| | Bad: `notes` | Good: `list_notes` |
| --- | --- | --- |
| Name | `notes` — a noun nobody says out loud | `list_notes` — the user's words, and a verb |
| Description | none | says what it returns, when to use it, and that it omits bodies |
| `limit` | free text | integer, 1 to 50, default 20 |
| `sort` | free text | enum: `newest` or `oldest` |
| Result size | every note, bodies included | one page of summaries, with a cursor |
| Result shape | a JSON string inside text | `structuredContent` matching an output schema, plus a sentence |
| On a bad id | `throw new Error("ERR_NOTES")` | `isError: true` with the next step to take |
| Annotations | none | `readOnlyHint: true` |

## Why the good version gets called correctly more often

**The name is a search key.** Some clients, claude.ai among them, load a
connector's tools on demand: they search tool names and descriptions for the
words in the user's request and show the model only the matches. A user asking
"list my notes" matches `list_notes`. Nothing in that sentence matches `notes`,
so the tool can be hidden before the model ever sees it.

**The description answers "when", not "what".** `list_notes` opens by saying
what it returns and then names the situations that should trigger it. That is
what lets the model choose between it and `get_note` instead of guessing.

**The schema turns arguments into a menu.** Free-text `sort` accepts "recent",
"newest first" and "date-desc", and the handler can only implement one of them.
An enum shows the model the two values that exist, and a third value is refused
before the handler runs, so the failure is immediate and specific. The same
reasoning applies to `limit`: a string where the code needs a number is a call
that fails every time.

Better still, the refusal teaches. Send `sort: "recent"` to the real
`list_notes` and the reply is an `isError` result reading "Invalid option:
expected one of \"newest\"|\"oldest\"". The model reads the two valid values and
retries correctly, without another guess and without the user seeing a failure.
`tests/notes.test.ts` asserts this, so the message cannot quietly disappear.

**The result fits in a conversation.** Returning every note with its full body
fills the model's context with text it did not ask for, and later instructions
get crowded out. One page of summaries, with the bodies available through
`get_note`, keeps every call small and lets the model ask for more when it needs
to.

**Failure is a message, not a stack trace.** `ERR_NOTES` tells the model nothing,
so all it can do is tell the user the service is down. "No note has the id … Call
`list_notes` to find the right id" gives it a next step, and the `isError` result
keeps the protocol healthy instead of turning a missing record into a transport
failure.

**Annotations let the host protect the user.** `readOnlyHint: true` tells Claude
and ChatGPT that `list_notes` changes nothing, so they can call it freely.
`delete_note` carries `destructiveHint: true`, which is what lets a host ask the
user before a note disappears rather than after.
