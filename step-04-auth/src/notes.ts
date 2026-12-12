import { z } from "zod";
import type { Identity } from "./identity";

export const MAX_TITLE_LENGTH = 120;
export const MAX_BODY_LENGTH = 5000;
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 24;

export const noteSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(MAX_TITLE_LENGTH),
  body: z.string().min(1).max(MAX_BODY_LENGTH),
  tags: z.array(z.string().min(1).max(MAX_TAG_LENGTH)).max(MAX_TAGS),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Note = z.infer<typeof noteSchema>;

export const noteSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  excerpt: z.string(),
  tags: z.array(z.string()),
  updatedAt: z.string(),
});

export type NoteSummary = z.infer<typeof noteSummarySchema>;

type NoteMetadata = Omit<NoteSummary, "id">;

export class NoteNotFoundError extends Error {
  readonly id: string;
  constructor(id: string) {
    super(`No note has the id "${id}" for this user. Call list_notes to find the right id.`);
    this.name = "NoteNotFoundError";
    this.id = id;
  }
}

export class InvalidCursorError extends Error {
  constructor() {
    super("That cursor is not one list_notes returned. Call list_notes again without a cursor to start over.");
    this.name = "InvalidCursorError";
  }
}

/** Tenant + user scoped key. Identity comes from the verified token, never input. */
function notePrefix(identity: Identity): string {
  return `org:${identity.orgId}:user:${identity.userId}:note:`;
}

function noteKey(identity: Identity, id: string): string {
  return `${notePrefix(identity)}${id}`;
}

function newId(now: Date): string {
  const stamp = now.toISOString().replace(/[^0-9]/g, "");
  return `${stamp}-${crypto.randomUUID().slice(0, 8)}`;
}

function excerptOf(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length <= 120 ? flat : `${flat.slice(0, 120)}...`;
}

function toSummary(note: Note): NoteSummary {
  return { id: note.id, title: note.title, excerpt: excerptOf(note.body), tags: note.tags, updatedAt: note.updatedAt };
}

export async function createNote(kv: KVNamespace, identity: Identity, input: { title: string; body: string; tags: string[] }): Promise<Note> {
  const now = new Date();
  const timestamp = now.toISOString();
  const note: Note = { id: newId(now), title: input.title, body: input.body, tags: input.tags, createdAt: timestamp, updatedAt: timestamp };
  const { id: _id, ...metadata } = toSummary(note);
  await kv.put(noteKey(identity, note.id), JSON.stringify(note), { metadata: metadata satisfies NoteMetadata });
  return note;
}

export async function getNote(kv: KVNamespace, identity: Identity, id: string): Promise<Note> {
  const raw = await kv.get(noteKey(identity, id), "text");
  if (raw === null) throw new NoteNotFoundError(id);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error(`Note "${id}" is stored as invalid JSON.`); }
  const checked = noteSchema.safeParse(parsed);
  if (!checked.success) throw new Error(`Note "${id}" is stored in a shape this version does not understand.`);
  return checked.data;
}

export async function deleteNote(kv: KVNamespace, identity: Identity, id: string): Promise<Note> {
  const note = await getNote(kv, identity, id);
  await kv.delete(noteKey(identity, id));
  return note;
}

export type ListNotesResult = { notes: NoteSummary[]; nextCursor: string | null; total: number };

function encodeCursor(offset: number): string { return btoa(String(offset)); }
function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  let decoded: string;
  try { decoded = atob(cursor); } catch { throw new InvalidCursorError(); }
  const offset = Number.parseInt(decoded, 10);
  if (!Number.isInteger(offset) || offset < 0 || String(offset) !== decoded) throw new InvalidCursorError();
  return offset;
}

async function orderedSummaries(kv: KVNamespace, identity: Identity, sort: "newest" | "oldest"): Promise<NoteSummary[]> {
  const prefix = notePrefix(identity);
  const collected: KVNamespaceListKey<NoteMetadata>[] = [];
  let kvCursor: string | undefined;
  for (;;) {
    const page = await kv.list<NoteMetadata>({ prefix, cursor: kvCursor ?? null, limit: 1000 });
    collected.push(...page.keys);
    if (page.list_complete) break;
    kvCursor = page.cursor;
    if (collected.length >= 5000) break;
  }
  const ordered = collected
    .filter((key): key is KVNamespaceListKey<NoteMetadata> & { metadata: NoteMetadata } => key.metadata !== undefined)
    .sort((a, b) => a.metadata.updatedAt.localeCompare(b.metadata.updatedAt));
  if (sort === "newest") ordered.reverse();
  return ordered.map((key) => ({ id: key.name.slice(prefix.length), ...key.metadata }));
}

export async function listNotes(kv: KVNamespace, identity: Identity, options: { limit: number; cursor?: string; sort: "newest" | "oldest" }): Promise<ListNotesResult> {
  const offset = decodeCursor(options.cursor);
  const ordered = await orderedSummaries(kv, identity, options.sort);
  const pageItems = ordered.slice(offset, offset + options.limit);
  const nextOffset = offset + pageItems.length;
  return { notes: pageItems, nextCursor: nextOffset < ordered.length ? encodeCursor(nextOffset) : null, total: ordered.length };
}

export async function listAllNoteSummaries(kv: KVNamespace, identity: Identity): Promise<NoteSummary[]> {
  return orderedSummaries(kv, identity, "newest");
}
