import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-17",
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		exports: {
			UserState: exports.durableObject({ storage: "sqlite" }),
			SalesReportWorkflow: exports.workflow({ name: "learn-mcp-step-17-sales-report" }),
		},
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-17-order-imports",
				deadLetterQueue: "learn-mcp-step-17-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-17-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
			triggers.queue({
				name: "learn-mcp-step-17-events",
				deadLetterQueue: "learn-mcp-step-17-events-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-17-events-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
		],
		env: {
			DB: bindings.d1({ id: "ee3eafad-a8eb-4ea7-a95e-177dfcfa25b2" }),
			SETTINGS_CACHE: bindings.kv({ id: "8e5c05798ad74c4293ca5543e756e092" }),
			HYPERDRIVE: bindings.hyperdrive({
				id: "9c921211d0d34562a033f4ac9537132a",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "fff4edae5662409780251d4a60c3b2b4",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-17", exportName: "UserState" }),
			ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-17-order-imports" }),
			EVENTS_QUEUE: bindings.queue({ name: "learn-mcp-step-17-events" }),
			SALES_REPORT: bindings.workflow({ name: "learn-mcp-step-17-sales-report", worker: "learn-mcp-step-17", exportName: "SalesReportWorkflow" }),
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-17.raziasohail1987.workers.dev"),
			CONFIRMATION_SECRET: bindings.secret(),
		},
	},
});
