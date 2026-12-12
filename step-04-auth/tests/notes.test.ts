import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer, runWithDb } from "../src/server";
import { runWithContext } from "../src/context";
import type { Identity } from "../src/identity";

type TestEnv = { NOTES: KVNamespace; DB: D1Database };
function getEnv(): TestEnv { return env as unknown as TestEnv; }

const MIGRATION_SQL = `
create table if not exists "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade, "activeOrganizationId" text);
create table if not exists "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "jwks" ("id" text not null primary key, "publicKey" text not null, "privateKey" text not null, "createdAt" date not null, "expiresAt" date, "alg" text, "crv" text);
create table if not exists "oauthClient" ("id" text not null primary key, "clientId" text not null unique, "clientSecret" text, "disabled" integer default false, "skipConsent" integer, "enableEndSession" integer, "scopes" text, "userId" text references "user" ("id") on delete cascade, "createdAt" date, "updatedAt" date, "name" text, "uri" text, "icon" text, "contacts" text, "tos" text, "policy" text, "softwareId" text, "softwareVersion" text, "softwareStatement" text, "redirectUris" text not null, "postLogoutRedirectUris" text, "tokenEndpointAuthMethod" text, "grantTypes" text, "responseTypes" text, "public" integer, "type" text, "requirePKCE" integer, "referenceId" text, "metadata" text);
create table if not exists "oauthRefreshToken" ("id" text not null primary key, "token" text not null, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text not null references "user" ("id") on delete cascade, "referenceId" text, "expiresAt" date, "createdAt" date, "revoked" date, "authTime" date, "scopes" text not null);
create table if not exists "oauthAccessToken" ("id" text not null primary key, "token" text unique, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "sessionId" text references "session" ("id") on delete set null, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "refreshId" text references "oauthRefreshToken" ("id") on delete cascade, "expiresAt" date, "createdAt" date, "scopes" text not null);
create table if not exists "oauthConsent" ("id" text not null primary key, "clientId" text not null references "oauthClient" ("clientId") on delete cascade, "userId" text references "user" ("id") on delete cascade, "referenceId" text, "scopes" text not null, "createdAt" date, "updatedAt" date);
create table if not exists "organization" ("id" text not null primary key, "name" text not null, "slug" text not null unique, "logo" text, "createdAt" date not null, "metadata" text);
create table if not exists "member" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "role" text not null, "createdAt" date not null);
create table if not exists "invitation" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "email" text not null, "role" text, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "inviterId" text not null references "user" ("id") on delete cascade);
`;

async function ensureSchema(db: D1Database) {
  // apply statements one by one (D1 exec supports single statements; use prepare/run)
  const statements = MIGRATION_SQL.split(";").map(s => s.trim()).filter(Boolean);
  for (const sql of statements) {
    await db.prepare(sql).run();
  }
}

async function seedOrg(db: D1Database, opts: { userId: string; email: string; name: string; orgId: string; role: string }) {
  const now = new Date().toISOString();
  await db.prepare(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)`)
    .bind(opts.userId, opts.name, opts.email, now, now).run();
  await db.prepare(`INSERT OR IGNORE INTO "organization" (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`)
    .bind(opts.orgId, "Test Org", `org-${opts.orgId}`, now).run();
  await db.prepare(`INSERT OR IGNORE INTO "member" (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`)
    .bind(`mem-${opts.userId}-${opts.orgId}`, opts.orgId, opts.userId, opts.role, now).run();
}



async function callToolAs<T>(identity: Identity, name: string, args: Record<string, unknown>) {
  const { NOTES, DB } = getEnv();
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const result = await runWithDb(DB, () => runWithContext({ identity, kv: NOTES }, () => client.callTool({ name, arguments: args })));
    return result as T;
  } finally {
    await client.close();
    await server.close();
  }
}

async function listToolsAs(identity: Identity) {
  const { NOTES, DB } = getEnv();
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await runWithDb(DB, () => runWithContext({ identity, kv: NOTES }, () => client.listTools()));
  } finally {
    await client.close();
    await server.close();
  }
}

async function readResourceAs(identity: Identity, uri: string) {
  const { NOTES, DB } = getEnv();
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await runWithDb(DB, () => runWithContext({ identity, kv: NOTES }, () => client.readResource({ uri })));
  } finally {
    await client.close();
    await server.close();
  }
}

async function listResourcesAs(identity: Identity) {
  const { NOTES, DB } = getEnv();
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await runWithDb(DB, () => runWithContext({ identity, kv: NOTES }, () => client.listResources()));
  } finally {
    await client.close();
    await server.close();
  }
}

async function listResourceTemplatesAs(identity: Identity) {
  const { NOTES, DB } = getEnv();
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await runWithDb(DB, () => runWithContext({ identity, kv: NOTES }, () => client.listResourceTemplates()));
  } finally {
    await client.close();
    await server.close();
  }
}

async function listPromptsAs(identity: Identity) {
  const { NOTES, DB } = getEnv();
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await runWithDb(DB, () => runWithContext({ identity, kv: NOTES }, () => client.listPrompts()));
  } finally {
    await client.close();
    await server.close();
  }
}

async function getPromptAs(identity: Identity, name: string, args: Record<string, string>) {
  const { NOTES, DB } = getEnv();
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await runWithDb(DB, () => runWithContext({ identity, kv: NOTES }, () => client.getPrompt({ name, arguments: args })));
  } finally {
    await client.close();
    await server.close();
  }
}

const alice: Identity = { userId: "user-alice", orgId: "org-a", role: "owner", email: "alice@a.test" };

type Created = { id: string; title: string; createdAt: string; updatedAt: string };
type WholeNote = { id: string; title: string; body: string; tags: string[]; createdAt: string; updatedAt: string };
type NoteSummary = { id: string; title: string; excerpt: string; tags: string[]; updatedAt: string };
type Listed = { notes: NoteSummary[]; nextCursor: string | null; total: number };

async function createNoteAs(identity: Identity, title: string, body = "Called Ali at Karachi Foods, wants a price list on Friday.") {
  const res = await callToolAs<any>(identity, "create_note", { title, body, tags: ["karachi"] });
  expect(res.isError).toBeFalsy();
  return res.structuredContent as Created;
}

describe("notes tools (authenticated, per-user)", () => {
  it("saves a note and reads the whole note back", async () => {
    const created = await createNoteAs(alice, "Karachi Foods price list");
    const reply = await callToolAs<any>(alice, "get_note", { id: created.id });
    expect(reply.isError).toBeFalsy();
    const note = reply.structuredContent as WholeNote;
    expect(note.title).toBe("Karachi Foods price list");
    expect(note.body).toContain("price list on Friday");
    expect(note.tags).toEqual(["karachi"]);
  });

  it("lists summaries without the note body", async () => {
    await createNoteAs(alice, "Summary shape check", "A body that must not appear in a list result.");
    const reply = await callToolAs<any>(alice, "list_notes", { limit: 50 });
    const listed = reply.structuredContent as Listed;
    expect(listed.notes.length).toBeGreaterThan(0);
    const summary = listed.notes.find((note) => note.title === "Summary shape check");
    expect(summary).toBeDefined();
    expect(summary).not.toHaveProperty("body");
    expect(summary!.excerpt).toContain("A body that must not appear");
  });

  it("pages through notes without repeating one", async () => {
    await createNoteAs(alice, "Page test one");
    await createNoteAs(alice, "Page test two");
    await createNoteAs(alice, "Page test three");
    const first = (await callToolAs<any>(alice, "list_notes", { limit: 2 })).structuredContent as Listed;
    expect(first.notes).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = (await callToolAs<any>(alice, "list_notes", { limit: 2, cursor: first.nextCursor! })).structuredContent as Listed;
    const firstIds = new Set(first.notes.map((n) => n.id));
    for (const n of second.notes) expect(firstIds.has(n.id)).toBe(false);
  });

  it("answers newest first by default and oldest first on request", async () => {
    const older = await createNoteAs(alice, "Order test older");
    await new Promise((resolve) => setTimeout(resolve, 10));
    const newer = await createNoteAs(alice, "Order test newer");
    const newest = (await callToolAs<any>(alice, "list_notes", { limit: 50, sort: "newest" })).structuredContent as Listed;
    const oldest = (await callToolAs<any>(alice, "list_notes", { limit: 50, sort: "oldest" })).structuredContent as Listed;
    const newestIds = newest.notes.map((n) => n.id);
    const oldestIds = oldest.notes.map((n) => n.id);
    expect(newestIds.indexOf(newer.id)).toBeLessThan(newestIds.indexOf(older.id));
    expect(oldestIds.indexOf(older.id)).toBeLessThan(oldestIds.indexOf(newer.id));
  });

  it("returns a recoverable error for an id that matches no note", async () => {
    const reply = await callToolAs<any>(alice, "get_note", { id: "20990101000000000-deadbeef" });
    expect(reply.isError).toBe(true);
    expect(reply.content[0].text).toContain("list_notes");
  });

  it("refuses an empty title before the handler runs", async () => {
    const reply = await callToolAs<any>(alice, "create_note", { title: "   ", body: "Body is fine." });
    expect(reply.isError).toBe(true);
    const text = String(reply.content?.[0]?.text ?? "");
    expect(text.toLowerCase()).toMatch(/invalid|error/);
  });

  it("refuses a sort value that is not in the enum", async () => {
    const reply = await callToolAs<any>(alice, "list_notes", { sort: "recent" });
    expect(reply.isError).toBe(true);
    const text = String(reply.content?.[0]?.text ?? "");
    expect(text).toContain("newest");
    expect(text).toContain("oldest");
  });

  it("deletes a note and then reports it missing", async () => {
    const created = await createNoteAs(alice, "Delete me");
    const deleted = await callToolAs<any>(alice, "delete_note", { id: created.id });
    expect(deleted.isError).toBeFalsy();
    expect((deleted.structuredContent as { deleted: boolean }).deleted).toBe(true);
    const again = await callToolAs<any>(alice, "get_note", { id: created.id });
    expect(again.isError).toBe(true);
  });

  it("keeps concurrent creates apart", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Concurrent note ${i + 1}`);
    const created = await Promise.all(titles.map((title) => createNoteAs(alice, title)));
    const uniqueIds = new Set(created.map((note) => note.id));
    expect(uniqueIds.size).toBe(titles.length);
    const listed = (await callToolAs<any>(alice, "list_notes", { limit: 50, sort: "newest" })).structuredContent as Listed;
    const listedTitles = new Set(listed.notes.map((note) => note.title));
    for (const title of titles) expect(listedTitles.has(title)).toBe(true);
  });

  it("tells hosts which tools only read and which one destroys data", async () => {
    const { tools } = await listToolsAs(alice);
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect([...byName.keys()].sort()).toEqual(["create_note", "delete_note", "get_note", "list_company_members", "list_notes"]);
    expect(byName.get("list_notes")!.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("get_note")!.annotations?.readOnlyHint).toBe(true);
    expect(byName.get("create_note")!.annotations?.readOnlyHint).toBe(false);
    expect(byName.get("delete_note")!.annotations?.destructiveHint).toBe(true);
  });
});

describe("resources and prompts", () => {
  it("lists note://{id} as a resource template", async () => {
    const res = await listResourceTemplatesAs(alice);
    expect(res.resourceTemplates.map((t) => t.uriTemplate)).toContain("note://{id}");
  });

  it("publishes each note as a resource and reads it back", async () => {
    const created = await createNoteAs(alice, "Resource on the shelf", "Pick this up when the buyer calls.");
    const list = await listResourcesAs(alice);
    const resource = list.resources.find((r) => r.uri === `note://${created.id}`);
    expect(resource).toBeDefined();
    expect(resource!.name).toBe("Resource on the shelf");

    const read = await readResourceAs(alice, `note://${created.id}`);
    const content = read.contents[0];
    expect(content.uri).toBe(`note://${created.id}`);
    const text = "text" in content ? content.text : "";
    expect(text).toContain("Pick this up");
  });

  it("answers a missing note resource as not found", async () => {
    await expect(readResourceAs(alice, "note://20990101000000000-deadbeef")).rejects.toThrow();
  });

  it("offers summarize_notes with an optional tag and renders it", async () => {
    const prompts = await listPromptsAs(alice);
    const prompt = prompts.prompts.find((p) => p.name === "summarize_notes");
    expect(prompt).toBeDefined();
    const tag = prompt!.arguments?.find((a) => a.name === "tag");
    expect(tag?.required).toBeFalsy();

    const withoutTag = await getPromptAs(alice, "summarize_notes", {});
    expect(withoutTag.messages[0].content.type).toBe("text");
    expect((withoutTag.messages[0].content as any).text).toContain("list_notes");

    const withTag = await getPromptAs(alice, "summarize_notes", { tag: "karachi" });
    expect((withTag.messages[0].content as any).text).toContain("\"karachi\"");
  });
});

describe("list_company_members admin vs member", () => {
  it("allows admin/owner and forbids member with a clear 403-style error", async () => {
    const { DB } = getEnv();
    await ensureSchema(DB);
    const orgId = "org-admin-test";
    await seedOrg(DB, { userId: "owner-1", email: "owner@co.test", name: "Owner", orgId, role: "owner" });
    await seedOrg(DB, { userId: "member-1", email: "member@co.test", name: "Member", orgId, role: "member" });
    await seedOrg(DB, { userId: "admin-1", email: "admin@co.test", name: "Admin", orgId, role: "admin" });

    const ownerRes = await callToolAs<any>({ userId: "owner-1", orgId, role: "owner" }, "list_company_members", {});
    expect(ownerRes.isError).toBeFalsy();
    const members = ownerRes.structuredContent.members as Array<{ userId: string; role: string }>;
    expect(members.length).toBe(3);
    expect(members.map((m) => m.userId).sort()).toEqual(["admin-1", "member-1", "owner-1"]);

    const adminRes = await callToolAs<any>({ userId: "admin-1", orgId, role: "admin" }, "list_company_members", {});
    expect(adminRes.isError).toBeFalsy();

    const memberRes = await callToolAs<any>({ userId: "member-1", orgId, role: "member" }, "list_company_members", {});
    expect(memberRes.isError).toBe(true);
    expect(String(memberRes.content?.[0]?.text ?? "")).toMatch(/forbidden/i);
    expect(String(memberRes.content?.[0]?.text ?? "")).toMatch(/admin|owner/i);
  });
});


