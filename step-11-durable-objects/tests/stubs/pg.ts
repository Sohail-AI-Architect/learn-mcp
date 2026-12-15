/**
 * Stand-in for node-postgres in the workerd test run.
 *
 * The workerd suite (tests/) covers authentication, OAuth and the MCP plumbing.
 * Postgres is not reachable from it, and node-postgres's CommonJS requires
 * cannot be resolved by workerd's module loader, so `pg` is aliased to this
 * file there (see vitest.config.ts). Every real SQL test lives in tests-db/ and
 * runs under Node with `npm run test:db`.
 *
 * Constructing a client here fails loudly rather than pretending to work, so a
 * test that accidentally reaches the database cannot pass by accident.
 */

export type ClientConfig = {
  connectionString?: string;
  application_name?: string;
};

const MESSAGE =
  "No Postgres in the workerd test run. Database tests live in tests-db/ and run with npm run test:db.";

export class Client {
  constructor(_config?: ClientConfig) {
    // Deliberately not throwing here: the Worker constructs the client only
    // when a sales tool runs, and those tools check for a connection string
    // first. connect() is where a real call would go and where we refuse.
  }

  on(_event: string, _listener: (...args: unknown[]) => void): this {
    return this;
  }

  async connect(): Promise<void> {
    throw new Error(MESSAGE);
  }

  async query(): Promise<never> {
    throw new Error(MESSAGE);
  }

  async end(): Promise<void> {
    return undefined;
  }
}

export default { Client };
