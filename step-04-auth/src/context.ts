import { AsyncLocalStorage } from "node:async_hooks";
import type { Identity, Role } from "./identity";

export type RequestContext = {
  identity: Identity;
  kv: KVNamespace;
};

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function getContext(): RequestContext {
  const ctx = storage.getStore();
  if (!ctx) {
    throw new Error("No request context. This tool must be called through the authenticated /mcp endpoint.");
  }
  return ctx;
}

/**
 * Resolve the caller's identity from verified access-token claims.
 * - userId comes from `sub` (verified by requireMcpAuth).
 * - orgId comes from the `org_id` claim minted at token issuance. If missing,
 *   fall back to the user's active organization in DB (server-side only).
 * - role is looked up in the membership table on EVERY request so removal or
 *   demotion takes effect on the next call.
 * - if the user has no organization yet (first sign-in), create a personal one.
 *
 * Nothing here trusts tool arguments.
 */
export async function resolveIdentity(
  db: D1Database,
  claims: { sub?: string; org_id?: unknown; email?: unknown },
): Promise<Identity> {
  const userId = typeof claims.sub === "string" ? claims.sub : "";
  if (!userId) throw new Error("Access token is missing subject (sub).");

  const email = typeof claims.email === "string" ? claims.email : undefined;

  // Resolve organization: prefer the verified token claim; else active org; else create one.
  let orgId = typeof claims.org_id === "string" && claims.org_id ? claims.org_id : null;

  if (!orgId) {
    const session = await db
      .prepare(
        `SELECT activeOrganizationId as orgId FROM session WHERE userId = ? ORDER BY createdAt DESC LIMIT 1`,
      )
      .bind(userId)
      .first<{ orgId: string | null }>();
    orgId = session?.orgId ?? null;
  }

  if (!orgId) {
    orgId = await ensurePersonalOrg(db, userId, email);
  }

  // Membership/role is re-checked on every request (never cached / never trusted from token).
  const member = await db
    .prepare(`SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`)
    .bind(orgId, userId)
    .first<{ role: string }>();

  if (!member) {
    // The token names an org the user is no longer a member of (removed, or stale claim).
    throw new ForbiddenError("You are not a member of this company. Ask an admin to invite you.");
  }

  const role = normalizeRole(member.role);
  return { userId, orgId, role, email };
}

class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}

function normalizeRole(role: string): Role {
  if (role === "owner" || role === "admin" || role === "member") return role;
  // Better Auth may store comma-separated roles; treat presence of owner/admin as that role.
  const parts = role.split(",").map((r) => r.trim());
  if (parts.includes("owner")) return "owner";
  if (parts.includes("admin")) return "admin";
  return "member";
}

async function ensurePersonalOrg(db: D1Database, userId: string, email?: string): Promise<string> {
  // Re-check: maybe created concurrently.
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

  // Create org + owner membership. Use a batch for atomicity on D1.
  await db.batch([
    db.prepare(`INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)`).bind(orgId, name, slug, now),
    db.prepare(`INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`).bind(
      memberId,
      orgId,
      userId,
      "owner",
      now,
    ),
    // Mark it active on the latest session.
    db
      .prepare(
        `UPDATE session SET activeOrganizationId = ? WHERE id = (SELECT id FROM session WHERE userId = ? ORDER BY createdAt DESC LIMIT 1)`,
      )
      .bind(orgId, userId),
  ]);

  return orgId;
}

export function jsonError(message: string, status = 400): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
