import { bindings, defineConfig, exports, triggers } from "cf/config";

// Modes: dev / staging / production (select with: cf deploy --mode <mode>).
const MODES = {
  dev:        { name: "learn-mcp-step-18-dev",     url: "http://localhost:8787" },
  staging:    { name: "learn-mcp-step-18-staging",  url: "https://learn-mcp-step-18-staging.raziasohail1987.workers.dev" },
  production: { name: "learn-mcp-step-18",          url: "https://learn-mcp-step-18.raziasohail1987.workers.dev" },
} as const;
const production = {
  d1Id: "32847fa7-f02c-4946-80b3-0b20101fbc15",
  kvId: "6d34fd9cf83b401eb83e37c3d14dadb4",
  hyperdriveShared: "37344a78128e42d498dd3f4f92082cc8",
  hyperdriveDedicated: "bab1bac03bf941079605786c7878ad6a",
};

function stagingResources() {
  const ids = {
    d1Id: process.env.STAGING_D1_ID,
    kvId: process.env.STAGING_KV_ID,
    hyperdriveShared: process.env.STAGING_HYPERDRIVE_SHARED,
    hyperdriveDedicated: process.env.STAGING_HYPERDRIVE_DEDICATED,
  };
  const reserved = Object.values(production);
  const seen = new Set<string>();
  for (const [key, value] of Object.entries(ids)) {
    const format = key === "d1Id" ? /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/ : /^[a-f0-9]{32}$/;
    if (!value || !format.test(value) || reserved.includes(value) || seen.has(value)) {
      throw new Error("Missing, invalid or reused staging binding: " + key);
    }
    seen.add(value);
  }
  return ids as typeof production;
}

export default defineConfig(({ mode: requested }) => {
  const mode = !requested || requested === "test" || requested === "development" ? "dev" : requested;
  if (mode !== "dev" && mode !== "production" && mode !== "staging") throw new Error("Invalid Worker mode");
  const cfg = MODES[mode];
  const RES = mode === "staging" ? stagingResources() : production;
  return {
    worker: {
      name: cfg.name,
      compatibilityDate: "2026-12-15",
      entrypoint: "src/index.ts",
      observability: { enabled: true },
      exports: {
        UserState: exports.durableObject({ storage: "sqlite" }),
        SalesReportWorkflow: exports.workflow({ name: `${cfg.name}-sales-report` }),
      },
      triggers: [
        triggers.queue({ name: `${cfg.name}-order-imports`, deadLetterQueue: `${cfg.name}-order-imports-dlq`, maxBatchSize: 10, maxBatchTimeout: 5, maxRetries: 3, retryDelay: 30 }),
        triggers.queue({ name: `${cfg.name}-order-imports-dlq`, maxBatchSize: 10, maxBatchTimeout: 5 }),
        triggers.queue({ name: `${cfg.name}-events`, deadLetterQueue: `${cfg.name}-events-dlq`, maxBatchSize: 10, maxBatchTimeout: 5, maxRetries: 3, retryDelay: 30 }),
        triggers.queue({ name: `${cfg.name}-events-dlq`, maxBatchSize: 10, maxBatchTimeout: 5 }),
      ],
      env: {
        APP_MODE: bindings.text(mode),
        DB: bindings.d1({ id: RES.d1Id }),
        SETTINGS_CACHE: bindings.kv({ id: RES.kvId }),
        HYPERDRIVE: bindings.hyperdrive({ id: RES.hyperdriveShared, dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" } }),
        HYPERDRIVE_DEDICATED: bindings.hyperdrive({ id: RES.hyperdriveDedicated, dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" } }),
        USER_STATE: bindings.durableObject({ worker: cfg.name, exportName: "UserState" }),
        ORDER_IMPORTS: bindings.queue({ name: `${cfg.name}-order-imports` }),
        EVENTS_QUEUE: bindings.queue({ name: `${cfg.name}-events` }),
        SALES_REPORT: bindings.workflow({ name: `${cfg.name}-sales-report`, worker: cfg.name, exportName: "SalesReportWorkflow" }),
        AI: bindings.ai(),
        BETTER_AUTH_SECRET: bindings.secret(),
        BETTER_AUTH_URL: bindings.text(cfg.url),
        CONFIRMATION_SECRET: bindings.secret(),
      },
    },
  };
});
