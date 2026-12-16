# OBSERVABILITY.md — Step 19

## What to look at when something breaks

### 1) Live logs (fastest)
- Local/dev: `npx cf observability tail learn-mcp-step-19` (streams live Worker logs).
- Look for structured JSON lines with fields: `event`, `tool`, `orgId`, `userId`, `durationMs`, `result`, `errorType`, `requestId`.

### 2) Stored logs (Workers Logs)
- Cloudflare dashboard: Workers & Pages -> `learn-mcp-step-19` -> Logs.
- Filter by `tool`, `orgId`, `requestId`, or `errorType`.
- Logs are structured JSON (no secrets, no full personal data).

### 3) Traces
- Cloudflare dashboard: Workers & Pages -> `learn-mcp-step-19` -> Traces.
- Use `requestId` to follow one MCP call across Worker -> DB/Hyperdrive -> queue/workflow boundaries.
- Custom spans (where enabled) wrap DB, queue, and workflow calls.

### 4) Metrics
- Cloudflare dashboard: Workers & Pages -> `learn-mcp-step-19` -> Metrics.
- Watch request count, error rate, CPU time, queue backlog/failures.

### 5) CLI quick checks
- `npx cf observability tail learn-mcp-step-19`
- `npx cf o11y telemetry query <saved-query.json>` (for account telemetry queries)
- `npx cf queues info learn-mcp-step-19-order-imports` / `...-events` for queue backlog.

## What gets logged (and what does not)
- Logged: tool name, org/user IDs (internal IDs), duration, result, error type, requestId, queue/workflow IDs.
- Never logged: secrets, tokens, passwords, authorization headers, cookies, full personal data, raw DB credentials.
