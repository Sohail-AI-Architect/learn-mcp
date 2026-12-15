import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "learn-mcp-step-14",
		compatibilityDate: "2026-12-15",
		entrypoint: "src/index.ts",
		exports: {
			UserState: exports.durableObject({ storage: "sqlite" }),
			SalesReportWorkflow: exports.workflow({ name: "learn-mcp-step-14-sales-report" }),
		},
		triggers: [
			triggers.queue({
				name: "learn-mcp-step-14-order-imports",
				deadLetterQueue: "learn-mcp-step-14-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
				maxRetries: 3,
				retryDelay: 30,
			}),
			triggers.queue({
				name: "learn-mcp-step-14-order-imports-dlq",
				maxBatchSize: 10,
				maxBatchTimeout: 5,
			}),
		],
		env: {
			DB: bindings.d1({ id: "eaf0d751-0158-4a42-aed7-aacb8d36094c" }),
			SETTINGS_CACHE: bindings.kv({ id: "c080ef210f7c441c94d8bb5fcdc24e04" }),
			HYPERDRIVE: bindings.hyperdrive({
				id: "767a9b0c151c48fe8faef998ea05b998",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			HYPERDRIVE_DEDICATED: bindings.hyperdrive({
				id: "61d2029a77e2467082e2249f48eb258a",
				dev: { connectionString: process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_DEDICATED ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder?sslmode=disable" },
			}),
			USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-14", exportName: "UserState" }),
			ORDER_IMPORTS: bindings.queue({ name: "learn-mcp-step-14-order-imports" }),
			SALES_REPORT: bindings.workflow({ name: "learn-mcp-step-14-sales-report", worker: "learn-mcp-step-14", exportName: "SalesReportWorkflow" }),
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-14.raziasohail1987.workers.dev"),
		},
	},
});
