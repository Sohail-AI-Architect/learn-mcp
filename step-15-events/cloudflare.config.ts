import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-15",
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		exports: {
			UserState: exports.durableObject({ storage: "sqlite" }),
			SalesReportWorkflow: exports.workflow({ name: "learn-mcp-step-15-sales-report" }),
		},
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-15-order-imports",
				deadLetterQueue: "learn-mcp-step-15-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-15-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
			triggers.queue({
				name: "learn-mcp-step-15-events",
				deadLetterQueue: "learn-mcp-step-15-events-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-15-events-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
		],
		env: {
			DB: bindings.d1({ id: "871e4cb7-0fbf-4185-8afe-d2f7091a175a" }),
			SETTINGS_CACHE: bindings.kv({ id: "6b54a15f957249bb8e6754b2987c3872" }),
			HYPERDRIVE: bindings.hyperdrive({
				id: "39cf21d6029247718ce43502df836233",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "d0755d08e61d4f07b5c330c7a436f4c2",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-15", exportName: "UserState" }),
			ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-15-order-imports" }),
			EVENTS_QUEUE: bindings.queue({ name: "learn-mcp-step-15-events" }),
			SALES_REPORT: bindings.workflow({ name: "learn-mcp-step-15-sales-report", worker: "learn-mcp-step-15", exportName: "SalesReportWorkflow" }),
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-15.raziasohail1987.workers.dev"),
		},
	},
});
