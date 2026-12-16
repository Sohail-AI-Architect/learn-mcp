import { bindings, defineConfig, exports, triggers } from "cf/config";

// Modes: dev / staging / production (select with: cf deploy --mode <mode>).
// Free-tier quota note: staging/production share the same D1/KV/Hyperdrive resources in this bootcamp step;
// in a real deployment each mode would have its own D1 database, Neon branch, and Hyperdrive config.
const MODES = {
  dev:        { name: "learn-mcp-step-19-dev",     url: "http://localhost:8787" },
  staging:    { name: "learn-mcp-step-19-staging",  url: "https://learn-mcp-step-19-staging.raziasohail1987.workers.dev" },
  production: { name: "learn-mcp-step-19",          url: "https://learn-mcp-step-19.raziasohail1987.workers.dev" },
} as const;
type Mode = keyof typeof MODES;
const mode = ((globalThis as any).process?.env?.CF_MODE || "production") as Mode;
const cfg = MODES[mode] ?? MODES.production;

const RES = {
  d1Id: "544b0dd5-fd29-46dd-b968-64204a0ff47c",
  kvId: "dad101b38b1b4f7b8b3be80da0ba74ad",
  hyperdriveShared: "693cddadc11e4d109328da3f7a7f2242",
  hyperdriveDedicated: "543c7c7a7f92422587b621306e306059",
};

export default defineConfig({
  worker: {
    name: cfg.name,
    compatibilityDate: "2026-12-16",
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
});
