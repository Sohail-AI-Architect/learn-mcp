# Step 21 dashboard eval

- Cases: 20
- Contract check: PASS
- Model run: no (no ANTHROPIC_API_KEY; manual browser pass is the evidence)

| # | Prompt | Expected intent | Expected blocks | Contract | Model |
|---|---|---|---|---|---|
| 1 | How did we do last quarter? | overview | kpi, chart, table | PASS | not run |
| 2 | Give me a sales review for this month. | overview | kpi, chart, table | PASS | not run |
| 3 | Show revenue by month for this year. | revenue | kpi, chart, table | PASS | not run |
| 4 | Where does our revenue come from by category? | categories | kpi, chart, table | PASS | not run |
| 5 | Which products sell best? | products | kpi, chart, table | PASS | not run |
| 6 | Who are our best customers? | customers | kpi, table | PASS | not run |
| 7 | Where are our customers, and which cities buy the most? | cities | chart, table | PASS | not run |
| 8 | Show me the orders we shipped last month. | orders | kpi, chart, table | PASS | not run |
| 9 | List recent orders with their totals. | orders | kpi, chart, table | PASS | not run |
| 10 | How many orders are pending or cancelled? | order_status | kpi, chart, table | PASS | not run |
| 11 | Show the orders that are still pending. | orders | kpi, chart, table | PASS | not run |
| 12 | What is in my draft order? | draft | form, notice | PASS | not run |
| 13 | Start a new order for a customer. | order_entry | form | PASS | not run |
| 14 | How are my bulk order imports doing? | imports | kpi, table, notice | PASS | not run |
| 15 | Did my last import finish, and did any rows fail? | imports | kpi, table, notice | PASS | not run |
| 16 | Show me the status of my year-end sales report. | report | report | PASS | not run |
| 17 | Has the sales report Workflow finished yet? | report | report | PASS | not run |
| 18 | How much did we sell last year? | overview | kpi, chart, table | PASS | not run |
| 19 | Which categories made us the most money this quarter? | categories | kpi, chart, table | PASS | not run |
| 20 | Show my customers by city with how much they bought. | cities | chart, table | PASS | not run |

Each prompt is a realistic request, and the expected blocks match INTENT_PLAN, so the prompt set and the server cannot drift apart without this check failing.