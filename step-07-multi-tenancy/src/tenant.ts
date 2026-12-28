import type { DbClient as Client } from "./db.ts";
import { forTenant, withPgClient } from "./db.ts";

export type Role = "owner" | "admin" | "member";
export type TenantTier = "shared" | "dedicated";

export type TenantContext = {
  orgId: string;
  userId: string;
  role: Role;
  tier: TenantTier;
  /** Which Hyperdrive binding this tenant uses (from tenants table). */
  databaseBinding: "HYPERDRIVE" | "HYPERDRIVE_DEDICATED";
  requestId: string;
  email?: string;
};

export type TenantEnvelope = { orgId: string; userId: string; requestId: string };

export function tenantKey(ctx: Pick<TenantContext, "orgId">, ...parts: string[]): string {
  const orgId = requireOrgId(ctx.orgId);
  const safeParts = parts.map((p) => {
    const v = String(p ?? "").trim();
    if (!v) throw new Error("tenantKey part must not be empty");
    if (v.includes(":")) throw new Error("tenantKey part must not contain ':'");
    return v;
  });
  return ["org", orgId, ...safeParts].join(":");
}

export function tenantObjectName(ctx: Pick<TenantContext, "orgId" | "userId">): string {
  return `org:${requireOrgId(ctx.orgId)}:user:${requireId(ctx.userId, "userId")}`;
}

export function toEnvelope(ctx: Pick<TenantContext, "orgId" | "userId" | "requestId">): TenantEnvelope {
  return { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId };
}

function requireOrgId(orgId: string): string {
  return requireId(orgId, "orgId");
}
function requireId(value: string, name: string): string {
  const v = typeof value === "string" ? value.trim() : "";
  if (!v) throw new Error(`Tenant context is missing ${name}.`);
  return v;
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function requireRole(ctx: Pick<TenantContext, "role">, allowed: readonly Role[], action: string): void {
  if (!allowed.includes(ctx.role)) {
    throw new ForbiddenError(
      `Forbidden: ${action} requires one of [${allowed.join(", ")}]. Your role is "${ctx.role}".`,
    );
  }
}

export function isForbidden(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { status?: number }).status === 403;
}

function normalizeRole(role: string): Role {
  if (role === "owner" || role === "admin" || role === "member") return role;
  const parts = role.split(",").map((r) => r.trim());
  if (parts.includes("owner")) return "owner";
  if (parts.includes("admin")) return "admin";
  return "member";
}

/** Resolve tenant from verified token claims. Membership/role re-checked on EVERY request. */
export async function resolveTenant(
  db: D1Database,
  sharedDatabaseUrl: string,
  claims: { sub?: string; org_id?: unknown; email?: unknown },
): Promise<TenantContext> {
  const userId = typeof claims.sub === "string" ? claims.sub : "";
  if (!userId) throw new Error("Access token is missing subject (sub).");
  const email = typeof claims.email === "string" ? claims.email : undefined;

  let orgId = typeof claims.org_id === "string" && claims.org_id ? claims.org_id : null;
  if (!orgId) {
    const session = await db
      .prepare(`SELECT activeOrganizationId as orgId FROM session WHERE userId = ? ORDER BY createdAt DESC LIMIT 1`)
      .bind(userId)
      .first<{ orgId: string | null }>();
    orgId = session?.orgId ?? null;
  }
  if (!orgId) {
    orgId = await ensurePersonalOrg(db, userId, email);
  }

  // Membership/role re-checked on every request (never cached / never trusted from token).
  const member = await db
    .prepare(`SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`)
    .bind(orgId, userId)
    .first<{ role: string }>();
  if (!member) {
    throw new ForbiddenError("You are not a member of this company. Ask an admin to invite you.");
  }
  const role = normalizeRole(member.role);

  // Resolve tier/binding from the shared control-plane tenants table.
  const routing = await resolveTenantRouting(sharedDatabaseUrl, orgId);

  return {
    orgId,
    userId,
    role,
    tier: routing.tier,
    databaseBinding: routing.databaseBinding,
    requestId: crypto.randomUUID(),
    email,
  };
}

type TenantRouting = { tier: TenantTier; databaseBinding: "HYPERDRIVE" | "HYPERDRIVE_DEDICATED" };

async function resolveTenantRouting(sharedDatabaseUrl: string, orgId: string): Promise<TenantRouting> {
  // In unit tests there is no real Postgres. Default to shared so auth/identity
  // tests can run without a DB; real environments always configure HYPERDRIVE.
  if (!sharedDatabaseUrl) {
    return { tier: "shared", databaseBinding: "HYPERDRIVE" };
  }
  return withPgClient(sharedDatabaseUrl, async (client) => {
    await client.query("begin");
    try {
      // Control-plane read: set tenant GUC so RLS allows reading this tenant's row.
      await client.query("select set_config('app.tenant_id', $1, true)", [orgId]);
      let res = await client.query(
        `select tier, database_binding from tenants where org_id = $1 limit 1`,
        [orgId],
      );
      if (res.rowCount === 0) {
        // Bootstrap: new org defaults to shared tier. Insert is tenant-scoped under RLS.
        await client.query(
          `insert into tenants (org_id, tier, database_binding) values ($1, 'shared', 'HYPERDRIVE')
           on conflict (org_id) do nothing`,
          [orgId],
        );
        res = await client.query(
          `select tier, database_binding from tenants where org_id = $1 limit 1`,
          [orgId],
        );
      }
      await client.query("commit");
      const row = res.rows[0] as { tier?: string; database_binding?: string } | undefined;
      const tier: TenantTier = row?.tier === "dedicated" ? "dedicated" : "shared";
      const databaseBinding = tier === "dedicated" ? "HYPERDRIVE_DEDICATED" : "HYPERDRIVE";
      // Also honor explicit binding name when valid.
      const binding = row?.database_binding === "HYPERDRIVE_DEDICATED" ? "HYPERDRIVE_DEDICATED" : databaseBinding;
      return { tier, databaseBinding: binding };
    } catch (e) {
      await client.query("rollback").catch(() => undefined);
      throw e;
    }
  });
}

async function ensurePersonalOrg(db: D1Database, userId: string, email?: string): Promise<string> {
  const existing = await db
    .prepare(`SELECT organizationId as orgId FROM member WHERE userId = ? ORDER BY createdAt ASC LIMIT 1`)
    .bind(userId)
    .first<{ orgId: string }>();
  if (existing?.orgId) return existing.orgId;

  const orgId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const now = new Date().toISOString();
  const base = (email?.split("@")[0] || "user").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "user";
  const slug = `${base}-${userId.slice(0, 8).toLowerCase()}`;
  const name = email ? `${email.split("@")[0]}'s workspace` : "Personal workspace";

  await db.batch([
    db.prepare(`INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`).bind(orgId, name, slug, now),
    db.prepare(`INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`).bind(
      memberId, orgId, userId, "owner", now,
    ),
    db.prepare(
      `UPDATE session SET activeOrganizationId = ? WHERE id = (SELECT id FROM session WHERE userId = ? ORDER BY createdAt DESC LIMIT 1)`,
    ).bind(orgId, userId),
  ]);
  return orgId;
}

export type DbEnv = {
  HYPERDRIVE: { connectionString: string };
  HYPERDRIVE_DEDICATED: { connectionString: string };
};

/** Pick the right database connection string for this tenant. Tools never call this directly. */
export function databaseUrlForTenant(ctx: TenantContext, env: DbEnv): string {
  if (ctx.tier === "dedicated" || ctx.databaseBinding === "HYPERDRIVE_DEDICATED") {
    const url = env.HYPERDRIVE_DEDICATED?.connectionString;
    if (!url) throw new Error("Dedicated tenant database is not configured (HYPERDRIVE_DEDICATED missing).");
    return url;
  }
  const url = env.HYPERDRIVE?.connectionString;
  if (!url) throw new Error("Shared database is not configured (HYPERDRIVE missing).");
  return url;
}

/** The ONLY way tool code should touch business data. Routes by tenant, sets tenant GUC per tx. */
export async function withTenant<T>(
  ctx: TenantContext,
  env: DbEnv,
  work: (tx: Client) => Promise<T>,
): Promise<T> {
  const url = databaseUrlForTenant(ctx, env);
  return withPgClient(url, (client) => forTenant(client, ctx, work));
}