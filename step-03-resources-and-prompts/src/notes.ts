import { env } from "cloudflare:workers";
import { z } from "zod";

// The notes live in Workers KV, bound as NOTES in cloudflare.config.ts. Nothing is
// kept in module scope: Cloudflare may answer the next call with a different
// copy of this Worker, so a Map here would lose data the moment traffic grows.

/** Longest title we accept. Keeps list results small and predictable. */
export const MAX_TITLE_LENGTH = 120;
/** Longest note body we accept, in characters. */
export const MAX_BODY_LENGTH = 5000;
/** How many tags one note may carry. */
export const MAX_TAGS = 10;
/** Longest single tag, in characters. */
export const MAX_TAG_LENGTH = 24;

/** A whole note, as stored and as returned by get_note. */
export const noteSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(MAX_TITLE_LENGTH),
  body: z.string().min(1).max(MAX_BODY_LENGTH),
  tags: z.array(z.string().min(1).max(MAX_TAG_LENGTH)).max(MAX_TAGS),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Note = z.infer<typeof noteSchema>;

/**
 * What list_notes returns for each note. Deliberately without `body`: a list of
 * twenty full notes would fill a model's context and crowd out the
 * conversation (the step's practice questions 3 and 7).
 */
export const noteSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  excerpt: z.string(),
  tags: z.array(z.string()),
  updatedAt: z.string(),
});

export type NoteSummary = z.infer<typeof noteSummarySchema>;

/** Where a note's value sits in KV. The prefix lets us list only notes. */
const NOTE_PREFIX = "note:";

/** The part of a note we copy into KV metadata, so listing never reads bodies. */
type NoteMetadata = Omit<NoteSummary, "id">;

/** Raised when an id matches no stored note. Handlers turn this into an error result. */
export class NoteNotFoundError extends Error {
  readonly id: string;

  constructor(id: string) {
    super(`No note has the id "${id}". Call list_notes to find the right id.`);
    this.name = "NoteNotFoundError";
    this.id = id;
  }
}

/** Raised when a cursor was not produced by this server. */
export class InvalidCursorError extends Error {
  constructor() {
    super('That cursor is not one list_notes returned. Call list_notes again without a cursor to start over.');
    this.name = "InvalidCursorError";
  }
}

function notes(): KVNamespace {
  // Reached only if the binding is missing, which is a deployment mistake, not
  // something the model can fix. Say so plainly instead of failing obscurely.
  if (!env.NOTES) {
    throw new Error("The NOTES Workers KV binding is missing. Add it to cloudflare.config.ts, then run `npm run typecheck` so the Env type picks it up.");
  }
  return env.NOTES;
}

function noteKey(id: string): string {
  return `${NOTE_PREFIX}${id}`;
}

/**
 * Ids sort by creation time, so KV's ascending key order is also oldest-first.
 * The ISO stamp gives that for free; the random suffix keeps them unique when
 * two notes arrive in the same millisecond.
 */
function newId(now: Date): string {
  const stamp = now.toISOString().replace(/[^0-9]/g, "");
  return `${stamp}-${crypto.randomUUID().slice(0, 8)}`;
}

/** One line of body, short enough to sit in a list result. */
function excerptOf(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length <= 120 ? flat : `${flat.slice(0, 120)}…`;
}

function toSummary(note: Note): NoteSummary {
  return {
    id: note.id,
    title: note.title,
    excerpt: excerptOf(note.body),
    tags: note.tags,
    updatedAt: note.updatedAt,
  };
}

export async function createNote(input: { title: string; body: string; tags: string[] }): Promise<Note> {
  const now = new Date();
  const timestamp = now.toISOString();
  const note: Note = {
    id: newId(now),
    title: input.title,
    body: input.body,
    tags: input.tags,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  // The metadata repeats the summary fields so list_notes can page and sort
  // without fetching every body.
  const { id: _id, ...metadata } = toSummary(note);
  await notes().put(noteKey(note.id), JSON.stringify(note), { metadata: metadata satisfies NoteMetadata });

  return note;
}

export async function getNote(id: string): Promise<Note> {
  const raw = await notes().get(noteKey(id), "text");
  if (raw === null) {
    throw new NoteNotFoundError(id);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Note "${id}" is stored as invalid JSON. It cannot be read by this version of the server.`);
  }

  const checked = noteSchema.safeParse(parsed);
  if (!checked.success) {
    throw new Error(`Note "${id}" is stored in a shape this version of the server does not understand.`);
  }
  return checked.data;
}

export async function deleteNote(id: string): Promise<Note> {
  // Read first so the reply can name what was removed, and so a missing id
  // becomes a clear message rather than a silent success.
  const note = await getNote(id);
  await notes().delete(noteKey(id));
  return note;
}

export type ListNotesResult = {
  notes: NoteSummary[];
  nextCursor: string | null;
  total: number;
};

function encodeCursor(offset: number): string {
  return btoa(String(offset));
}

function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) {
    return 0;
  }
  let decoded: string;
  try {
    decoded = atob(cursor);
  } catch {
    throw new InvalidCursorError();
  }
  const offset = Number.parseInt(decoded, 10);
  if (!Number.isInteger(offset) || offset < 0 || String(offset) !== decoded) {
    throw new InvalidCursorError();
  }
  return offset;
}

/**
 * Every note summary in the requested order, from one KV scan. KV lists keys in
 * ascending order and offers no reverse option, so we read the key set (names
 * and metadata only, never the bodies) and sort it in this copy of the Worker,
 * then the caller takes what it needs. That is fine at notes-demo scale; step 5
 * moves business data to Postgres, where ordering and paging belong.
 */
async function orderedSummaries(sort: "newest" | "oldest"): Promise<NoteSummary[]> {
  const collected: KVNamespaceListKey<NoteMetadata>[] = [];
  let kvCursor: string | undefined;
  for (;;) {
    const page = await notes().list<NoteMetadata>({
      prefix: NOTE_PREFIX,
      cursor: kvCursor ?? null,
      limit: 1000,
    });
    collected.push(...page.keys);
    if (page.list_complete) {
      break;
    }
    kvCursor = page.cursor;
    // A guard against an unbounded scan: this endpoint is a demo, not a report.
    if (collected.length >= 5000) {
      break;
    }
  }

  const ordered = collected
    .filter((key): key is KVNamespaceListKey<NoteMetadata> & { metadata: NoteMetadata } => key.metadata !== undefined)
    .sort((a, b) => a.metadata.updatedAt.localeCompare(b.metadata.updatedAt));

  if (sort === "newest") {
    ordered.reverse();
  }

  return ordered.map((key) => ({
    id: key.name.slice(NOTE_PREFIX.length),
    ...key.metadata,
  }));
}

export async function listNotes(options: {
  limit: number;
  cursor?: string;
  sort: "newest" | "oldest";
}): Promise<ListNotesResult> {
  const offset = decodeCursor(options.cursor);
  const ordered = await orderedSummaries(options.sort);

  const pageItems = ordered.slice(offset, offset + options.limit);
  const nextOffset = offset + pageItems.length;
  return {
    notes: pageItems,
    nextCursor: nextOffset < ordered.length ? encodeCursor(nextOffset) : null,
    total: ordered.length,
  };
}

/**
 * Every note summary, newest first. `resources/list` in SDK 2.4 returns a single
 * unpaged result (it ignores the client's cursor), so the resource list needs the
 * whole set rather than a page.
 */
export async function listAllNoteSummaries(): Promise<NoteSummary[]> {
  return orderedSummaries("newest");
}
