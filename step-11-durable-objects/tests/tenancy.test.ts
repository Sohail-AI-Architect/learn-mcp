import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";

type TestEnv = { DB: D1Database; BETTER_AUTH_SECRET: string; BETTER_AUTH_URL: string; HYPERDRIVE: Hyperdrive; HYPERDRIVE_DEDICATED: Hyperdrive; SETTINGS_CACHE: KVNamespace; AI: any; EMBEDDING_MODE?: string; USER_STATE: any };

function getEnv(): TestEnv {
  const base = env as unknown as Partial<TestEnv>;
  return {
    DB: base.DB as D1Database,
    BETTER_AUTH_SECRET: base.BETTER_AUTH_SECRET ?? "test-secret-at-least-32-chars-long-0000",
    BETTER_AUTH_URL: base.BETTER_AUTH_URL ?? "https://example.com",
    HYPERDRIVE: { connectionString: "" } as Hyperdrive,
    HYPERDRIVE_DEDICATED: { connectionString: "" } as Hyperdrive,
    SETTINGS_CACHE: (base as any).SETTINGS_CACHE ?? ({ get: async () => null, put: async () => {}, delete: async () => {} } as unknown as KVNamespace),
    AI: (base as any).AI ?? { run: async () => { throw new Error('AI binding should not be called in tests; use EMBEDDING_MODE=test'); } },
    EMBEDDING_MODE: 'test',
    USER_STATE: (base as any).USER_STATE as any,
  };
}

const AUTH_SQL = `
create table if not exists "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);
create table if not exists "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade, "activeOrganizationId" text);
create table if not exists "organization" ("id" text not null primary key, "name" text not null, "slug" text not null unique, "logo" text, "createdAt" date not null, "metadata" text);
create table if not exists "member" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "role" text not null, "createdAt" date not null);
create table if not exists "invitation" ("id" text not null primary key, "organizationId" text not null references "organization" ("id") on delete cascade, "email" text not null, "role" text, "status" text not null, "expiresAt" date not null, "createdAt" date not null, "inviterId" text not null references "user" ("id") on delete cascade);
`;

let ready = false;
async function ensure(db: D1Database) {
  if (ready) return;
  for (const sql of AUTH_SQL.split(";").map(s=>s.trim()).filter(Boolean)) await db.prepare(sql).run();
  ready = true;
}

import { resolveTenant, requireRole } from "../src/tenant";

describe("tenant context (D1-backed)", () => {
  it("removed member is denied on next request (membership re-checked)", async () => {
    const testEnv = getEnv();
    await ensure(testEnv.DB);
    const now = new Date().toISOString();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES ('u1','A','a@example.com',1,?,?)`).bind(now,now).run();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO organization (id,name,slug,createdAt) VALUES ('org1','Org 1','org-1',?)`).bind(now).run();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO member (id,organizationId,userId,role,createdAt) VALUES ('m1','org1','u1','member',?)`).bind(now).run();

    const t1 = await resolveTenant(testEnv.DB, "", { sub: "u1", org_id: "org1", email: "a@example.com" });
    expect(t1.orgId).toBe("org1");
    expect(t1.role).toBe("member");

    await testEnv.DB.prepare(`DELETE FROM member WHERE organizationId='org1' AND userId='u1'`).run();
    await expect(resolveTenant(testEnv.DB, "", { sub: "u1", org_id: "org1", email: "a@example.com" })).rejects.toThrow(/not a member/i);
  });

  it("demoted admin loses admin power on next request (role re-checked)", async () => {
    const testEnv = getEnv();
    await ensure(testEnv.DB);
    const now = new Date().toISOString();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES ('u2','B','b@example.com',1,?,?)`).bind(now,now).run();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO organization (id,name,slug,createdAt) VALUES ('org2','Org 2','org-2',?)`).bind(now).run();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO member (id,organizationId,userId,role,createdAt) VALUES ('m2','org2','u2','admin',?)`).bind(now).run();

    const t1 = await resolveTenant(testEnv.DB, "", { sub: "u2", org_id: "org2", email: "b@example.com" });
    expect(t1.role).toBe("admin");
    expect(() => requireRole(t1, ["owner","admin"], "update_company_settings")).not.toThrow();

    await testEnv.DB.prepare(`UPDATE member SET role='member' WHERE organizationId='org2' AND userId='u2'`).run();
    const t2 = await resolveTenant(testEnv.DB, "", { sub: "u2", org_id: "org2", email: "b@example.com" });
    expect(t2.role).toBe("member");
    expect(() => requireRole(t2, ["owner","admin"], "update_company_settings")).toThrow(/forbidden/i);
  });

  it("user cannot resolve into a company they do not belong to", async () => {
    const testEnv = getEnv();
    await ensure(testEnv.DB);
    const now = new Date().toISOString();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO "user" (id,name,email,emailVerified,createdAt,updatedAt) VALUES ('u3','C','c@example.com',1,?,?)`).bind(now,now).run();
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO organization (id,name,slug,createdAt) VALUES ('org3','Org 3','org-3',?)`).bind(now).run();
    await expect(resolveTenant(testEnv.DB, "", { sub: "u3", org_id: "org3", email: "c@example.com" })).rejects.toThrow(/not a member/i);
  });
});