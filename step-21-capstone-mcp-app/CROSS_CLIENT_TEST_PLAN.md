# Cross-client manual test plan (Step 21)

Run the same checks in **claude.ai / Claude Desktop** and **ChatGPT** (custom MCP server) against the production URL after every release. Record pass/fail, notes, and screenshots.

| # | Area | Prompt / action | Expected | Claude | ChatGPT | Notes |
|---|---|---|---|---|---|---|
| 1 | Connect/auth | Connect server; complete sign-in | OAuth completes; server shows as connected | [ ] | [ ] | |
| 2 | Tools list | Ask "What tools do you have?" | Stockroom tools listed (orders/customers/products/reports/events) | [ ] | [ ] | |
| 3 | list_orders | "Show me the latest 10 orders." | Orders table/widget or structured list; tenant-scoped | [ ] | [ ] | |
| 4 | get_sales_summary | "How did sales look in March 2026?" | Sales summary/chart widget with numbers | [ ] | [ ] | |
| 5 | list_products | "What products do we have?" | Product list returned | [ ] | [ ] | |
| 6 | list_customers | "Who are our customers?" | Customer list returned | [ ] | [ ] | |
| 7 | open_order_form | "Open the form so I can create a new order." | Order form widget renders | [ ] | [ ] | |
| 8 | create_order (confirm path) | Create a valid order through form/tool | Order created; confirmation if required; no secret leak | [ ] | [ ] | |
| 9 | get_report_status | "What's the status of report <id>?" (or generate then check) | Status shown / task-status widget | [ ] | [ ] | |
| 10 | list_recent_events | "Show recent company events." | Recent events listed (tenant-scoped) | [ ] | [ ] | |
| 11 | Destructive confirmation | Attempt to cancel a report | Requires confirmation token / confirm_text; refuses wrong/missing confirm | [ ] | [ ] | |
| 12 | Tenant isolation sanity | Sign in as different company user; list orders | Only that company's data visible | [ ] | [ ] | |
| 13 | Error handling | Ask for nonexistent report/order | Clear recoverable error, no stack trace/secret | [ ] | [ ] | |
| 14 | Widget render | Open sales chart/orders table/task status | Widget renders; no broken layout/data leak | [ ] | [ ] | |
| 15 | Logs/observability | After one tool call, check `cf observability tail` | Structured log line with tool/orgId/userId/result/durationMs (no secrets) | [ ] | [ ] | |

## Evidence
- Save screenshots as `claude.png` and `chatgpt.png` in the step folder (crop private data).
- Record production URL, version ID, and any client-specific differences in `NOTES.md`.
