export type Role = "owner" | "admin" | "member";

export type Identity = {
  userId: string;
  orgId: string;
  role: Role;
  email?: string;
};

/**
 * The company (tenant) and role come only from the verified token / server-side
 * lookup. Tool handlers receive this resolved identity; they never take orgId or
 * userId as input.
 */
export function requireRole(identity: Identity, allowed: readonly Role[], action: string): void {
  if (!allowed.includes(identity.role)) {
    const err = new Error(
      `Forbidden: ${action} requires one of [${allowed.join(", ")}]. Your role is "${identity.role}".`,
    );
    (err as Error & { status?: number }).status = 403;
    throw err;
  }
}

export function isForbidden(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { status?: number }).status === 403;
}
