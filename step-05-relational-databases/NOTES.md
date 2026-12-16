https://learn-mcp-step-05.raziasohail1987.workers.dev/mcp

**Live `/mcp` URL:** https://learn-mcp-step-05.raziasohail1987.workers.dev/mcp

Notes for Step 05 (Stockroom's sales data on Neon Postgres). The step README is the
brief; this file is the evidence and the things I want to remember.

## What this step runs on

| Piece | Value |
| --- | --- |
| Worker | `learn-mcp-step-05` Ã¢â‚¬â€ https://learn-mcp-step-05.raziasohail1987.workers.dev |
| Auth database | D1 `learn-mcp-step-05-auth` (`f66c2ed4-9da4-4aa3-83c4-ad7f266f31fe`) |
| Business database | Neon project `learn-mcp-step-05` (`aged-bonus-50559677`, `aws-ap-southeast-1`, Postgres 18) |
| Branches | `main` Ã¢â€ â€™ `step-05` Ã¢â€ â€™ `dev` (app), `step-05-test` (tests), `prod` (deployed) |
| Driver | `pg` 8.23.1, one `Client` per unit of work, always closed |

Secrets live in `.dev.vars` (git-ignored, never printed in chat or output):

- `DATABASE_URL` Ã¢â€ â€™ the `dev` branch
- `TEST_DATABASE_URL` Ã¢â€ â€™ the `step-05-test` branch
- `PROD_DATABASE_URL` Ã¢â€ â€™ the `prod` branch (migrations only)

`.dev.vars.example` keeps placeholders only. The deployed Worker gets `DATABASE_URL`
and `BETTER_AUTH_SECRET` as Worker secrets, and `BETTER_AUTH_URL` as a plain variable
in `cloudflare.config.ts`, because the URL is public.

## Commands

```bash
npm run dev                 # local Worker
npm run typecheck           # cf workers types && tsc
npm test                    # workerd tests (no database)
npm run db:migrate          # apply db/migrations to DATABASE_URL (dev)
npm run db:migrate:test     # apply db/migrations to TEST_DATABASE_URL (test)
npm run db:migrate:prod     # apply db/migrations to PROD_DATABASE_URL (prod)
npm run test:db             # real-Postgres tests against the test branch
npm run db:anomalies        # the anomaly walkthrough quoted below
npm run db:seed -- --org <orgId>   # copy the demo year of sales into a company
```

## Why a real database in the tests

The tests talk to the `step-05-test` branch, not a mock. A mock would happily accept
`insert into order_items (quantity) values (0)` and tell me the design is fine.
Only Postgres can tell me a check constraint fired, a composite foreign key refused
a cross-company row, or a migration rolled back cleanly.

The test branch is separate from `dev` on purpose: tests create and drop rows, and I
do not want them touching the data I click through in Claude.

## The error listener that keeps the isolate alive

Every `pg.Client` this project opens goes through `createPgClient()` in `src/db.ts`,
which attaches `client.on("error", ...)`. Without a listener, an EventEmitter that
emits `'error'` throws, and in a Worker that is an unhandled error that fails the
request. Neon suspends and drops idle connections, so this is a normal Tuesday, not
an edge case. The test proves both halves: the guarded client logs, and a bare
`Client` throws on the same event.

## 0001 Ã¢â‚¬â€ the flat spreadsheet (the problem)

`staging.flat_sales`: one row per order line, a year of sales for three companies
(293 rows, 149 orders, 3 companies). Customer name, email and city repeat on every
line, as do product name, category and price. Planted on purpose:

- rows where one cell holds two products (`'Classic Cola, Sea Salt Chips'`) and one
  cell holds two quantities (`'2, 1'`)
- Ayesha with both `Lahore` and `Islamabad`
- Bilal with both `Karachi` and `karachi`
- `Yuzu Sparkling Tea`, sold exactly once
- no way to record a customer before their first order

### Update anomaly

```sql
select customer_email, array_agg(distinct customer_city order by customer_city) as cities
from staging.flat_sales
where org_id = 'org-demo-stockroom'
group by customer_email
having count(distinct customer_city) > 1
order by customer_email
```

| customer_email | cities |
| --- | --- |
| ayesha.khan@example.com | Islamabad, Lahore |
| bilal.ahmed@example.com | Karachi, karachi |

Fixing the newest rows by hand leaves the older rows wrong, because the city is
copied onto every line:

```sql
update staging.flat_sales
set customer_city = 'Rawalpindi'
where org_id = 'org-demo-stockroom'
  and lower(customer_email) = 'ayesha.khan@example.com'
  and order_date >= date '2026-06-01';

select customer_city, count(*) as rows
from staging.flat_sales
where org_id = 'org-demo-stockroom' and lower(customer_email) = 'ayesha.khan@example.com'
group by customer_city
order by customer_city;
```

| customer_city | rows |
| --- | --- |
| Lahore | 11 |
| Rawalpindi | 8 |

Eleven rows still say Lahore. One customer, two "truths".

### Insert anomaly

The only place a customer can be recorded is an order line, so a prospective
customer needs a fake order:

```sql
insert into staging.flat_sales
  (org_id, order_id, order_date, customer_name, customer_email, customer_city,
   product_name, product_category, unit_price, quantity)
values
  ('org-demo-stockroom', null, date '2026-12-01', 'Nadia Iqbal',
   'nadia.iqbal@example.com', 'Sialkot', null, null, null, null);
```

```
ERROR: null value in column "order_id" of relation "flat_sales" violates not-null constraint
```

To get her in, the salesperson invents `SO-DEMO-FAKE-9999` with a `No product` line
at zero price Ã¢â‚¬â€ and that fake sale then shows up in revenue reports:

| order_id | product_name | quantity | unit_price |
| --- | --- | --- | --- |
| SO-DEMO-FAKE-9999 | No product | 0 | 0.00 |

### Delete anomaly

`Yuzu Sparkling Tea` exists only because it was sold once. Delete that sale and the
product's name, category and price disappear with it:

```sql
select product_name, count(*) as rows
from staging.flat_sales
where product_name = 'Yuzu Sparkling Tea'
group by product_name;
```

| product_name | rows |
| --- | --- |
| Yuzu Sparkling Tea | 1 |

After `delete from staging.flat_sales where org_id = 'org-demo-stockroom' and product_name = 'Yuzu Sparkling Tea'`:

| rows_left |
| --- |
| 0 |

The sale is gone (correct) and so is the catalog entry (wrong).

`npm run db:anomalies` runs all three, and every mutation runs inside a transaction
that is rolled back, so the demo can be repeated and the data stays as it was.

## 0002 Ã¢â‚¬â€ first normal form

Rule: one value per cell, no repeating groups.

Offending columns in `staging.flat_sales`: `product_name` (`'Classic Cola, Sea Salt
Chips'`), `quantity` (text holding `'2, 1'`).

`staging.sales_1nf` splits each cell with `unnest(string_to_array(...))`, adds a
`line_no` so lines stay distinct, makes `quantity` an integer with a `quantity > 0`
check. The migration checks itself: the number of split lines must equal the sum of
the comma-separated parts of every flat row, so a split that loses a line fails the
migration instead of silently shrinking the data (293 flat rows Ã¢â€ â€™ 297 lines).

Mistake I made and fixed: my first version took the product's price from the
*latest* sale for every row, which quietly rewrote history Ã¢â‚¬â€ a line sold at 1,850
was recorded at the later 2,035. Atomic rows keep their own price; only a split
row (which has no price in its cell) borrows the catalog value. A test now locks
this down.

## 0003 Ã¢â‚¬â€ second normal form

Rule: every non-key column depends on the whole key.

Key of `staging.sales_1nf` is `(org_id, order_id, line_no)`. The partial
dependencies are `customer_name`, `customer_email`, `customer_city` (they depend on
`order_id` alone) and `product_name`, `product_category`, `unit_price` (they depend
on the product alone). So they move into `customers_2nf`, `products_2nf`,
`orders_2nf`, and `order_items_2nf` keeps only keys plus the facts about the line.

`customers_2nf` keeps one city per customer Ã¢â‚¬â€ the value from their most recent
order Ã¢â‚¬â€ which resolves the Lahore/Islamabad and Karachi/karachi conflicts in one
place.

## 0004 Ã¢â‚¬â€ third normal form, and the production tables

Rule: no non-key column depends on another non-key column.

`products_2nf.category` is the offender: the category name depends on the category,
not the product, so it repeats on every product in it. It moves to `categories`, and
`products` points at it with `(org_id, category_id)`.

The production tables: `categories`, `customers`, `products`, `orders`,
`order_items`.

- **Tenant safety by key, not by trust.** `org_id` is on every row and inside every
  primary key Ã¢â‚¬â€ `(org_id, order_id)`, `(org_id, product_id)`, and so on Ã¢â‚¬â€ and every
  foreign key carries `org_id` too. A row in company B cannot point at company A's
  customer, product or order even if someone passes A's id: Postgres refuses it.
  The cross-tenant test asserts exactly that (`23503`).
- **Rules in the database.** `NOT NULL` everywhere it matters, `CHECK` for positive
  quantities/prices and a plausible order date, `UNIQUE (org_id, email)`,
  `UNIQUE (org_id, name)` for categories and products. Uniqueness is per company,
  so the same person can be a customer of two companies Ã¢â‚¬â€ and the test proves that
  a duplicate email inside one company is refused (`23505`).
- **`order_items.unit_price` stays, on purpose.** It is the price paid, a fact about
  the sale. It must not follow the catalog price, or every report for last year
  changes when a price changes today. The demo data proves it: `Olive Oil 1L` sells
  at 1,850.00 before 1 June 2026 and 2,035.00 after, while `products.list_price` is
  today's 2,035.00. Both facts are true and both are stored.

Staging tables (`staging.flat_sales`, `sales_1nf`, `*_2nf`) are kept as evidence of
each stage; they are not used by the server.

## Seeding a company

`npm run db:seed -- --org <orgId>` copies the demo company's normalized rows into
another company's `org_id`, inside one transaction, idempotently:

- categories, customers and products upsert by composite key
- orders and order items insert only if missing, so history is never rewritten
- every insert starts with the target `org_id`, so no row can land in another
  company or point at another company's key
- it refuses an `orgId` that is not a plausible company id, and refuses to run
  before the demo data exists

Verified on `dev`: `org-demo-stockroom` Ã¢â€ â€™ 4 categories, 5 customers, 11 products,
51 orders, 101 order items, and a second run changes nothing. The test suite runs
the same check on two throwaway companies.

## The three read-only tools

| Tool | Input | What it returns |
| --- | --- | --- |
| `describe_schema` | none | Tables, columns and types, primary keys, unique constraints, foreign keys (all composite with `org_id`) and check constraints. **No sample rows**, so the answer stays short as the schema grows. |
| `answer_business_question` | `question` (enum of ten), `limit` (1-20, optional) | One of ten named questions, each a fixed parameterized query scoped to the caller's `org_id`. |
| `compare_designs` | none | The same measurements against `staging.flat_sales` and the 3NF tables for the caller's company, with the numeric difference and an explanation of each anomaly. |

The ten questions: `monthly_revenue`, `top_products`, `revenue_by_category`,
`customer_lifetime_value`, `customers_by_city`, `average_order_value`,
`order_status_breakdown`, `repeat_customers`, `single_sale_products`,
`price_history_changes`.

Why this shape:

- **No SQL from the model.** The input schema has no SQL field at all, so there is
  nothing to sanitize. Each question is a query I wrote and reviewed, with the
  company passed as `$1`.
- **The company is never an argument.** `org_id` comes from `getContext().identity`,
  resolved from the verified token and re-checked against the membership table on
  every request.
- **Read-only.** All three set `readOnlyHint: true`; none writes business data. The
  only write is the first-read seed, which copies demo rows into the caller's own
  company and is idempotent.
- **Text and structure.** Each tool returns a markdown table (hosts such as Claude
  show the model only the text) plus `structuredContent` for hosts that read it.

`order_status_breakdown` needed a status, so migration `0005_order_status.sql` adds
`orders.status` with a CHECK listing the five statuses the business uses, and spreads
the demo year deterministically. Status is one fact about one order, so 3NF keeps it
on `orders`; a status *history* would be a second table.

## First read seeds the caller's company

A new sign-in has an organization (created in step 4) but no sales rows, so the first
`answer_business_question` or `compare_designs` copies the demo company's dataset into
that org: reference data upserted, orders and order items inserted only if missing,
and the flat spreadsheet rows copied too (with the caller's `org_id`) so
`compare_designs` has both designs for the same company. One count query decides
whether to seed, and a second run changes nothing.

## Production

- Neon branch `prod` created from `step-05` (empty), then all five migrations applied
  from scratch with `npm run db:migrate:prod`: clean.
- `DATABASE_URL` (prod branch) and a fresh 64-hex `BETTER_AUTH_SECRET` set as Worker
  secrets with `cf workers secrets bulk-edit` from a temporary JSON file, so no value
  was ever printed or passed on a command line.
- `BETTER_AUTH_URL=https://learn-mcp-step-05.raziasohail1987.workers.dev` is a plain
  variable in `cloudflare.config.ts` (it is public, and Better Auth builds its
  discovery metadata and redirects from it).
- Verified after deploy: `GET /.well-known/oauth-protected-resource/mcp` Ã¢â€ â€™ 200,
  unauthenticated `POST /mcp` Ã¢â€ â€™ 401 with a `WWW-Authenticate` header naming the
  resource metadata.

## ER diagram (3NF)

Every table carries `org_id` and every primary/foreign key is composite with it,
so a row can only point to another row in the same company.

```mermaid
erDiagram
    CATEGORIES ||--o{ PRODUCTS : "categorizes"
    CUSTOMERS  ||--o{ ORDERS : "places"
    ORDERS     ||--o{ ORDER_ITEMS : "contains"
    PRODUCTS   ||--o{ ORDER_ITEMS : "sold as"

    CATEGORIES {
        text org_id PK
        text id PK
        text name
    }
    CUSTOMERS {
        text org_id PK
        text id PK
        text name
        text email
        text city
    }
    PRODUCTS {
        text org_id PK
        text id PK
        text category_id FK
        text name
        integer list_price
    }
    ORDERS {
        text org_id PK
        text id PK
        text customer_id FK
        date order_date
        text status
    }
    ORDER_ITEMS {
        text org_id PK
        text order_id PK,FK
        integer line_no PK
        text product_id FK
        integer quantity
        integer unit_price
    }
```

Screenshot evidence (Claude + ChatGPT, both showing the schema explanation and
business-question answers): [claude.png](./claude.png) and [chatgpt.png](./chatgpt.png).

## Test results

- `npm run typecheck` Ã¢â‚¬â€ clean
- `npm test` Ã¢â‚¬â€ 12/12 (workerd: auth, OAuth/CIMD flow, tool list, all four tools
  advertised as read-only, and a clear error when `DATABASE_URL` is absent)
- `npm run test:db` Ã¢â‚¬â€ 24/24 against the `step-05-test` branch: migrations in order,
  1NF atomicity and line count, 2NF column shape, 3NF category reference, `org_id`
  in every table and key, cross-tenant refusal, all three anomalies fixed,
  constraints, price history, price-at-sale, idempotent seeding, the schema tool,
  all ten questions, per-company scoping of every question, first-read seeding, and
  the flat-vs-normalized comparison

## Things to remember

- `pg` warns once that `sslmode=require` will change meaning in pg v9 (today it
  behaves like `verify-full`, which is what we want). When pg 9 arrives, write
  `sslmode=verify-full` explicitly in the connection string.
- Free-plan limiting factor is branches per project (10), not branches per repo:
  `main`, `step-05`, `dev`, `step-05-test` and `prod` are 5 of them.
- `DATABASE_URL` reaches the deployed Worker as a secret
  (`cf workers secrets update DATABASE_URL`); `db/migrations` is the only way the
  schema changes, and the runner refuses an edited file.
- Tools run in the Workers runtime against Neon through `pg`. The workerd test
  suite aliases `pg` to a stub (its CommonJS requires do not load in the test
  runner), so the SQL is proven by `npm run test:db` under Node and the packaging
  by `cf build`/`cf deploy`. If a deployed tool reports a connection error, that
  is the place to look.

## Reflection (three lines)

- I learned how to split a messy sales spreadsheet into 3NF tables and answer business questions with fixed, read-only SQL tools scoped to one company.
- The hard part was keeping org_id in every key and debugging the flat-vs-normalized comparison; I got past it by running the real Neon tests and checking the anomaly numbers.
- Next I will learn how to make these data tools production-safe with Hyperdrive, writes, and row-level security.