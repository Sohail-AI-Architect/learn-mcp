import { bindings, defineConfig, exports, triggers } from "cf/config";

import { stagingAccount, stagingOrigin, worker } from "./scripts/staging-target.ts";

// Modes: dev / staging / production (select with: cf deploy --mode <mode>).
const MODES = {
  dev:        { name: "learn-mcp-step-21-dev",     url: "http://localhost:8787" },
  staging:    { name: worker, get url() { return stagingOrigin(process.env.MCP_STAGING_SUBDOMAIN_21); } },
  production: { name: "learn-mcp-step-21",          url: "https://learn-mcp-step-21.raziasohail1987.workers.dev" },
} as const;
const production = {
  d1Id: "44018148-94ca-4523-9493-707ad961706f",
  kvId: "b841e5a8d3b445278b7abc5331931d21",
  hyperdriveShared: "c1379e9be7904f198adc39ebd1d37999",
  hyperdriveDedicated: "560e27b177fc4d9abc6d2d9da297f5eb",
};

function stagingResources() {
  const ids = {
    d1Id: process.env.STAGING_D1_ID,
    kvId: process.env.STAGING_KV_ID,
    hyperdriveShared: process.env.STAGING_HYPERDRIVE_SHARED,
    hyperdriveDedicated: process.env.STAGING_HYPERDRIVE_DEDICATED,
  };
  const reserved = [...Object.values(production), "9321e59ccf7d481c9d4e4dfd0edf7496"];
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
    ...(mode === "staging" ? { accountId: stagingAccount(process.env.CLOUDFLARE_ACCOUNT_ID) } : {}),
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
        // The isolated inventory pilot has no Stripe integration.
        ...(mode === "staging" ? {} : {
          STRIPE_SECRET_KEY: bindings.secret(),
          STRIPE_WEBHOOK_SECRET: bindings.secret(),
          STRIPE_PRICE_PRO: bindings.secret(),
          STRIPE_PRICE_TEAM: bindings.secret(),
        }),
      },
    },
  };
});
