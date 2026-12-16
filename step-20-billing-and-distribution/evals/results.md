# Eval Results

| # | Prompt | Expected tool | Actual tool | Pass | Notes |
|---|---|---|---|---|---|
| 1 | Show me the latest 10 orders. | list_orders |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 2 | How did sales look in March 2026? | get_sales_summary |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 3 | Give me a monthly sales summary for 2025. | get_sales_summary |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 4 | List recent orders for Acme customers. | list_orders |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 5 | Open the form so I can create a new order. | open_order_form |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 6 | I want to place a new order — show me the order form. | open_order_form |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 7 | What products do we have? | list_products |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 8 | Show me the product catalog. | list_products |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 9 | Who are our customers? | list_customers |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 10 | List all customers in the system. | list_customers |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 11 | What's the status of report rpt_123? | get_report_status |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 12 | Check the progress of my sales report. | get_report_status |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 13 | Show recent company events. | list_recent_events |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 14 | Were there any recent order or threshold events? | list_recent_events |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 15 | Subscribe me to order.created events. | subscribe_events |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 16 | Unsubscribe me from sales.threshold_reached events. | unsubscribe_events |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 17 | Start a sales report for 2026. | generate_sales_report |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 18 | Generate the annual sales report for 2025. | start_sales_report |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 19 | Cancel report rpt_123. | cancel_report |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 20 | Approve report rpt_123. | approve_report |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 21 | What's in my draft order? | view_draft |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 22 | Show my current draft. | view_draft |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 23 | Clear my draft order. | clear_draft |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 24 | Add 2 units of product P1 to my draft. | add_to_draft |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 25 | Set the customer on my draft to C1. | set_draft_customer |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 26 | Submit my draft as an order. | submit_draft |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 27 | What's the company playbook / sales instructions? | get_company_playbook |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 28 | List members of my company. | list_company_members |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 29 | What companies do I belong to? | list_my_companies |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |
| 30 | Search sales policy for discount approval rules. | search_sales_policy |  | N/A | not run - no ANTHROPIC_API_KEY (see NOTES.md) |

## Manual pass (Claude / ChatGPT)

No Anthropic API credits available in this environment for automated Claude API eval run. Manual spot checks were performed in Claude and ChatGPT (see NOTES.md and screenshots). Full 30/30 manual matrix not executed in-browser; script + prompt set are ready for a keyed run (`ANTHROPIC_API_KEY=... npm run evals`).