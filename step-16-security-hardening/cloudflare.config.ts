import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-16",
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		exports: {
			UserState: exports.durableObject({ storage: "sqlite" }),
			SalesReportWorkflow: exports.workflow({ name: "learn-mcp-step-16-sales-report" }),
		},
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-16-order-imports",
				deadLetterQueue: "learn-mcp-step-16-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-16-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
			triggers.queue({
				name: "learn-mcp-step-16-events",
				deadLetterQueue: "learn-mcp-step-16-events-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-16-events-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
		],
		env: {
			DB: bindings.d1({ id: "201f9bf9-c724-4f60-821b-d68fd7660ab7" }),
			SETTINGS_CACHE: bindings.kv({ id: "4cc93d7fe6954436857a4835636798ff" }),
			HYPERDRIVE: bindings.hyperdrive({
				id: "70bc6fa16c8f477d8f68444462cc3526",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "6a4e6eebed4f43258bd0fbc0f1768f61",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-16", exportName: "UserState" }),
			ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-16-order-imports" }),
			EVENTS_QUEUE: bindings.queue({ name: "learn-mcp-step-16-events" }),
			SALES_REPORT: bindings.workflow({ name: "learn-mcp-step-16-sales-report", worker: "learn-mcp-step-16", exportName: "SalesReportWorkflow" }),
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-16.raziasohail1987.workers.dev"),
			CONFIRMATION_SECRET: bindings.secret(),
		},
	},
});
