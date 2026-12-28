import { Client, type ClientConfig } from "pg";
export type DbClient = Client;

export type TenantDbContext = { orgId: string };

/**
 * One place that opens Postgres connections. The connection string comes from a
 * secret/env or a Hyperdrive binding, never from a tool argument.
 */
export function createPgClient(
  connectionString: string,
  onError: (error: Error) => void = logClientError,
): Client {
  const config: ClientConfig = {
    connectionString,
    connectionTimeoutMillis: 10000,
    query_timeout: 30000,
    application_name: "learn-mcp-step-21",
  };
  const client = new Client(config);
  client.on("error", onError);
  return client;
}

function logClientError(error: Error): void {
  const code = (error as Error & { code?: string }).code;
  console.error(`[db] client error${code ? ` (${code})` : ""}`);
}

/** Connect, run the work, always close. */
export async function withPgClient<T>(
  connectionString: string,
  work: (client: Client) => Promise<T>,
  onError?: (error: Error) => void,
): Promise<T> {
  if (!connectionString) throw new Error("No Postgres connection string was provided.");
  const client = createPgClient(connectionString, onError);
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Run `work` inside a transaction pinned to one company.
 *
 * This is the only way tool code should touch business data: it opens a
 * transaction, sets `app.tenant_id` with `set_config(..., $1, true)` so the
 * setting is LOCAL to this transaction (never leaks on a pooled connection),
 * runs the work, then commits. On any error it rolls back.
 *
 * Row-level security reads `current_setting('app.tenant_id', true)` and fails
 * closed when it is NULL, so a query outside this helper sees no rows.
 */
export async function forTenant<T>(
  client: Client,
  ctx: TenantDbContext,
  work: (tx: Client) => Promise<T>,
): Promise<T> {
  const orgId = ctx.orgId?.trim();
  if (!orgId) throw new Error("Tenant context is missing orgId.");
  await client.query("begin");
  try {
    await client.query("select set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}
// A fixed SQL expression. Reads the context set by forTenant in this transaction.
export const tenantIdSql = "current_setting('app.tenant_id', true)";
