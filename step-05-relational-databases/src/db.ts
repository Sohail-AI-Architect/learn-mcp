import { Client, type ClientConfig } from "pg";
export type DbClient = Client;

/**
 * One place that opens Postgres connections, so every Client gets the same
 * treatment: the caller passes a connection string that came from a secret or
 * an env file, never from a tool argument, and every client carries an error
 * listener.
 *
 * Why the listener matters: a serverless Worker keeps a client alive between
 * queries. If Neon drops that idle TCP connection, node-postgres emits an
 * 'error' event on the Client. An EventEmitter with no 'error' listener throws,
 * which takes down the request (or the isolate) as an unhandled error. One
 * listener per client turns that into a log line and a clean failure.
 */
export function createPgClient(
  connectionString: string,
  onError: (error: Error) => void = logClientError,
): Client {
  const config: ClientConfig = {
    connectionString,
    // Shows up in Neon's session list, so a stray connection is easy to trace.
    connectionTimeoutMillis: 10000,
    query_timeout: 30000,
    application_name: "learn-mcp-step-05",
    // Neon requires TLS; the connection string's sslmode is honoured by pg.
  };
  const client = new Client(config);
  client.on("error", onError);
  return client;
}

function logClientError(error: Error): void {
  const code = (error as Error & { code?: string }).code;
  console.error(`[db] client error${code ? ` (${code})` : ""}`);
}

/**
 * Connect, run the work, always close. The `finally` runs even when the work
 * throws, so a failed query never leaks a connection.
 */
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
    // A connection that already failed can reject end(); that is not the
    // caller's problem.
    await client.end().catch(() => undefined);
  }
}
