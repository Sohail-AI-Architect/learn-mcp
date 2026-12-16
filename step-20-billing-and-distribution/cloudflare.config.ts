import { bindings, defineConfig, exports, triggers } from "cf/config";

// Modes: dev / staging / production (select with: cf deploy --mode <mode>).
// Free-tier quota note: staging/production share the same D1/KV/Hyperdrive resources in this bootcamp step;
// in a real deployment each mode would have its own D1 database, Neon branch, and Hyperdrive config.
const MODES = {
  dev:        { name: "learn-mcp-step-20-dev",     url: "http://localhost:8787" },
  staging:    { name: "learn-mcp-step-20-staging",  url: "https://learn-mcp-step-20-staging.raziasohail1987.workers.dev" },
  production: { name: "learn-mcp-step-20",          url: "https://learn-mcp-step-20.raziasohail1987.workers.dev" },
} as const;
type Mode = keyof typeof MODES;
const mode = ((globalThis as any).process?.env?.CF_MODE || "production") as Mode;
const cfg = MODES[mode] ?? MODES.production;

const RES = {
  d1Id: "dccd4736-0745-47b2-bd79-9bac001c57e1",
  kvId: "b5fe8dc0715d4a18913f3d7089dcd8bf",
  hyperdriveShared: "c1379e9be7904f198adc39ebd1d37999",
  hyperdriveDedicated: "560e27b177fc4d9abc6d2d9da297f5eb",
};

export default defineConfig({
  worker: {
    name: cfg.name,
    compatibilityDate: "2026-12-16",
    entrypoint: "src/index.ts",
    observability: { enabled: true },
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
      BillingUsage: exports.durableObject({ storage: "sqlite" }),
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
      BILLING_USAGE: bindings.durableObject({ worker: cfg.name, exportName: "BillingUsage" }),
      ORDER_IMPORTS: bindings.queue({ name: `${cfg.name}-order-imports` }),
      EVENTS_QUEUE: bindings.queue({ name: `${cfg.name}-events` }),
      SALES_REPORT: bindings.workflow({ name: `${cfg.name}-sales-report`, worker: cfg.name, exportName: "SalesReportWorkflow" }),
      AI: bindings.ai(),
      BETTER_AUTH_SECRET: bindings.secret(),
      BETTER_AUTH_URL: bindings.text(cfg.url),
      CONFIRMATION_SECRET: bindings.secret(),
      STRIPE_SECRET_KEY: bindings.secret(),
      STRIPE_WEBHOOK_SECRET: bindings.secret(),
      STRIPE_PRICE_PRO: bindings.secret(),
      STRIPE_PRICE_TEAM: bindings.secret(),
    },
  },
});
