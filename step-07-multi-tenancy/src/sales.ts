import type { DbClient as Client } from "./db.ts";

/**
 * The ten business questions, each a fixed, reviewed, parameterized query.
 *
 * The model chooses a name from an enum; it never writes SQL. Every query starts
 * with `org_id = $1` and the org comes from the caller's verified identity, so a
 * question can only ever read the caller's own company.
 */

export const BUSINESS_QUESTIONS = [
  "monthly_revenue",
  "top_products",
  "revenue_by_category",
  "customer_lifetime_value",
  "customers_by_city",
  "average_order_value",
  "order_status_breakdown",
  "repeat_customers",
  "single_sale_products",
  "price_history_changes",
] as const;

export type BusinessQuestion = (typeof BUSINESS_QUESTIONS)[number];

export type QuestionResult = {
  columns: string[];
  rows: Record<string, unknown>[];
  note?: string;
};

export const QUESTION_HELP: Record<BusinessQuestion, string> = {
  monthly_revenue: "Revenue, orders and items for each month, oldest first.",
  top_products: "Best-selling products by revenue (units and revenue). `limit` applies.",
  revenue_by_category: "Revenue and share of revenue for each product category.",
  customer_lifetime_value: "Customers ranked by total spend. `limit` applies.",
  customers_by_city: "Customer count, orders and revenue for each city.",
  average_order_value: "Overall average order value, with the smallest and largest order.",
  order_status_breakdown: "How many orders sit in each status, and the revenue in each.",
  repeat_customers: "Customers with more than one order.",
  single_sale_products: "Products sold at most once, which a flat design could lose.",
  price_history_changes: "Products whose sale price changed during the period.",
};

export async function runBusinessQuestion(
  client: Client,
  orgId: string,
  question: BusinessQuestion,
  limit = 5,
): Promise<QuestionResult> {
  switch (question) {
    case "monthly_revenue":
      return select(client, [orgId], `
        select
          to_char(date_trunc('month', o.ordered_at), 'YYYY-MM') as month,
          count(distinct o.order_id)::int as orders,
          coalesce(sum(i.quantity), 0)::int as items,
          round(coalesce(sum(i.quantity * i.unit_price), 0), 2)::float8 as revenue
        from orders o
        join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
        where o.org_id = $1
        group by 1
        order by 1
      `);

    case "top_products":
      return select(client, [orgId, limit], `
        select
          p.name as product,
          c.name as category,
          sum(i.quantity)::int as units,
          round(sum(i.quantity * i.unit_price), 2)::float8 as revenue
        from order_items i
        join products p on p.org_id = i.org_id and p.product_id = i.product_id
        join categories c on c.org_id = p.org_id and c.category_id = p.category_id
        where i.org_id = $1
        group by p.product_id, p.name, c.name
        order by revenue desc, product
        limit $2
      `);

    case "revenue_by_category":
      return select(client, [orgId], `
        select
          c.name as category,
          count(distinct p.product_id)::int as products_sold,
          sum(i.quantity)::int as units,
          round(sum(i.quantity * i.unit_price), 2)::float8 as revenue,
          round(100 * sum(i.quantity * i.unit_price)
                / nullif(sum(sum(i.quantity * i.unit_price)) over (), 0), 1)::float8 as revenue_pct
        from order_items i
        join products p on p.org_id = i.org_id and p.product_id = i.product_id
        join categories c on c.org_id = p.org_id and c.category_id = p.category_id
        where i.org_id = $1
        group by c.name
        order by revenue desc
      `);

    case "customer_lifetime_value":
      return select(client, [orgId, limit], `
        select
          cu.name as customer,
          cu.email,
          cu.city,
          count(distinct o.order_id)::int as orders,
          round(sum(i.quantity * i.unit_price), 2)::float8 as lifetime_revenue,
          max(o.ordered_at) as last_order
        from customers cu
        join orders o on o.org_id = cu.org_id and o.customer_id = cu.customer_id
        join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
        where cu.org_id = $1
        group by cu.customer_id, cu.name, cu.email, cu.city
        order by lifetime_revenue desc, customer
        limit $2
      `);

    case "customers_by_city":
      return select(client, [orgId], `
        select
          cu.city,
          count(distinct cu.customer_id)::int as customers,
          count(distinct o.order_id)::int as orders,
          round(coalesce(sum(i.quantity * i.unit_price), 0), 2)::float8 as revenue
        from customers cu
        left join orders o on o.org_id = cu.org_id and o.customer_id = cu.customer_id
        left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
        where cu.org_id = $1
        group by cu.city
        order by revenue desc, cu.city
      `);

    case "average_order_value":
      return select(client, [orgId], `
        select
          count(*)::int as orders,
          round(avg(total), 2)::float8 as average_order_value,
          round(min(total), 2)::float8 as smallest_order,
          round(max(total), 2)::float8 as largest_order
        from (
          select o.order_id, sum(i.quantity * i.unit_price) as total
          from orders o
          join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
          where o.org_id = $1
          group by o.order_id
        ) totals
      `);

    case "order_status_breakdown":
      return select(client, [orgId], `
        select
          o.status,
          count(distinct o.order_id)::int as orders,
          round(coalesce(sum(i.quantity * i.unit_price), 0), 2)::float8 as revenue,
          round(100.0 * count(distinct o.order_id)
                / sum(count(distinct o.order_id)) over (), 1)::float8 as orders_pct
        from orders o
        left join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
        where o.org_id = $1
        group by o.status
        order by orders desc, o.status
      `);

    case "repeat_customers":
      return select(client, [orgId], `
        select
          cu.name as customer,
          cu.email,
          count(distinct o.order_id)::int as orders,
          round(sum(i.quantity * i.unit_price), 2)::float8 as revenue
        from customers cu
        join orders o on o.org_id = cu.org_id and o.customer_id = cu.customer_id
        join order_items i on i.org_id = o.org_id and i.order_id = o.order_id
        where cu.org_id = $1
        group by cu.customer_id, cu.name, cu.email
        having count(distinct o.order_id) > 1
        order by orders desc, revenue desc, customer
      `);

    case "single_sale_products":
      return select(client, [orgId], `
        select
          p.name as product,
          c.name as category,
          p.list_price::float8 as list_price,
          count(i.order_id)::int as lines_sold,
          min(o.ordered_at) as first_sale
        from products p
        join categories c on c.org_id = p.org_id and c.category_id = p.category_id
        left join order_items i on i.org_id = p.org_id and i.product_id = p.product_id
        left join orders o on o.org_id = i.org_id and o.order_id = i.order_id
        where p.org_id = $1
        group by p.product_id, p.name, c.name, p.list_price
        having count(i.order_id) <= 1
        order by lines_sold, product
      `);

    case "price_history_changes":
      return select(client, [orgId], `
        select
          p.name as product,
          p.list_price::float8 as current_list_price,
          min(i.unit_price)::float8 as lowest_price_paid,
          max(i.unit_price)::float8 as highest_price_paid,
          count(distinct i.unit_price)::int as distinct_prices,
          min(o.ordered_at) as first_sale,
          max(o.ordered_at) as last_sale
        from products p
        join order_items i on i.org_id = p.org_id and i.product_id = p.product_id
        join orders o on o.org_id = i.org_id and o.order_id = i.order_id
        where p.org_id = $1
        group by p.product_id, p.name, p.list_price
        having count(distinct i.unit_price) > 1
        order by product
      `);
  }
}

async function select(
  client: Client,
  params: unknown[],
  sql: string,
): Promise<QuestionResult> {
  const result = await client.query(sql, params);
  return {
    columns: result.fields.map((field) => field.name),
    rows: result.rows as Record<string, unknown>[],
  };
}

// --- compare_designs -------------------------------------------------------

export type Difference = {
  metric: string;
  flat: number | string;
  normalized: number | string;
  explanation: string;
};

export type CompareResult = {
  differences: Difference[];
  anomalies: string[];
};

/**
 * Answers "what does the old spreadsheet get wrong?" with numbers from this
 * company's own data: the same rows, read once from staging.flat_sales and once
 * from the 3NF tables.
 */
export async function compareDesigns(client: Client, orgId: string): Promise<CompareResult> {
  const flat = await client.query<{
    rows: number;
    orders: number;
    customers: number;
    product_names: number;
    mixed_cells: number;
    revenue: number;
  }>(
    `select
       count(*)::int as rows,
       count(distinct order_id)::int as orders,
       count(distinct lower(customer_email))::int as customers,
       count(distinct btrim(product_name))::int as product_names,
       count(*) filter (where position(',' in product_name) > 0)::int as mixed_cells,
       coalesce(sum(
         case when quantity ~ '^[0-9]+$'
              then quantity::int * coalesce(unit_price, 0)
              else 0 end
       ), 0)::float8 as revenue
     from staging.flat_sales
     where org_id = $1`,
    [orgId],
  );

  const normalized = await client.query<{
    lines: number;
    orders: number;
    customers: number;
    products: number;
    revenue: number;
  }>(
    `select
       (select count(*) from order_items where org_id = $1)::int as lines,
       (select count(*) from orders where org_id = $1)::int as orders,
       (select count(*) from customers where org_id = $1)::int as customers,
       (select count(*) from products where org_id = $1)::int as products,
       (select coalesce(sum(quantity * unit_price), 0) from order_items where org_id = $1)::float8 as revenue`,
    [orgId],
  );

  const conflicts = await client.query<{ email: string; cities: string[] }>(
    `select lower(customer_email) as email,
            array_agg(distinct customer_city order by customer_city) as cities
     from staging.flat_sales
     where org_id = $1
     group by 1
     having count(distinct customer_city) > 1
     order by 1`,
    [orgId],
  );

  const caseVariants = await client.query<{ count: number }>(
    `select count(*)::int as count from (
       select lower(customer_email) as email
       from staging.flat_sales
       where org_id = $1
       group by 1
       having count(distinct customer_city) > count(distinct lower(customer_city))
     ) t`,
    [orgId],
  );

  const updateCost = await client.query<{ rows_for_one_customer: number }>(
    `select coalesce(max(rows), 0)::int as rows_for_one_customer from (
       select count(*) as rows
       from staging.flat_sales
       where org_id = $1
       group by lower(customer_email)
     ) t`,
    [orgId],
  );

  const singleSale = await client.query<{ flat: number; normalized: number }>(
    `select
       (select count(*) from (
          select btrim(product_name) as name
          from staging.flat_sales
          where org_id = $1 and position(',' in product_name) = 0
          group by 1 having count(*) = 1
        ) f)::int as flat,
       (select count(*) from (
          select product_id
          from order_items
          where org_id = $1
          group by 1 having count(*) = 1
        ) n)::int as normalized`,
    [orgId],
  );

  const f = flat.rows[0];
  const n = normalized.rows[0];

  const differences: Difference[] = [
    {
      metric: "Order lines",
      flat: f?.rows ?? 0,
      normalized: n?.lines ?? 0,
      explanation:
        "A cell holding several products is one spreadsheet row but several real order lines, so the flat table undercounts how much was sold.",
    },
    {
      metric: "Revenue",
      flat: f?.revenue ?? 0,
      normalized: n?.revenue ?? 0,
      explanation:
        "Rows that hold several products have no usable price or quantity, so the spreadsheet's revenue total misses them and comes out lower.",
    },
    {
      metric: "Distinct product records",
      flat: f?.product_names ?? 0,
      normalized: n?.products ?? 0,
      explanation:
        "The flat table repeats a product's name, category and price on every row, and its multi-product cells create names that are not real products.",
    },
    {
      metric: "Rows to change when one customer moves city",
      flat: updateCost.rows[0]?.rows_for_one_customer ?? 0,
      normalized: 1,
      explanation:
        "In the flat table the city is copied onto every order line, so an update must find them all or leave contradictions behind. Normalized, the city is stored once on the customer.",
    },
    {
      metric: "Customers with conflicting cities",
      flat: conflicts.rows.length,
      normalized: 0,
      explanation:
        "One customer, several city values, because each row was edited separately.",
    },
    {
      metric: "Customers whose city spells differently only by case",
      flat: caseVariants.rows[0]?.count ?? 0,
      normalized: 0,
      explanation:
        "Free-text cells accumulate 'Karachi' and 'karachi'; a normalized customers table holds one value per customer.",
    },
    {
      metric: "Products recorded only by a single sale",
      flat: singleSale.rows[0]?.flat ?? 0,
      normalized: singleSale.rows[0]?.normalized ?? 0,
      explanation:
        "In the flat table, deleting that one sale deletes the product's name, category and price with it. In the normalized design the product row survives the sale.",
    },
  ];

  const anomalies: string[] = [];

  if ((f?.mixed_cells ?? 0) > 0) {
    anomalies.push(
      `${f?.mixed_cells} row(s) put several products in one cell (for example "Classic Cola, Sea Salt Chips" with quantity "2, 1"). ` +
        `That breaks first normal form: the flat table has ${f?.rows} row(s) but the real number of order lines is ${n?.lines}, ` +
        `and its revenue total is ${round2((n?.revenue ?? 0) - (f?.revenue ?? 0))} lower because those cells carry no usable price or quantity.`,
    );
  }

  for (const conflict of conflicts.rows) {
    anomalies.push(
      `Update anomaly: ${conflict.email} appears with the cities ${conflict.cities.join(" and ")}. ` +
        "Each row was edited on its own, so the spreadsheet holds two versions of one fact.",
    );
  }

  if ((caseVariants.rows[0]?.count ?? 0) > 0) {
    anomalies.push(
      "Case-sensitivity duplicate: the same city is spelled with different capitalisation, so a report grouped by city counts it twice.",
    );
  }

  if ((singleSale.rows[0]?.flat ?? 0) > 0) {
    anomalies.push(
      `Delete anomaly: ${singleSale.rows[0]?.flat} product(s) exist only because of a single sale row. ` +
        "Deleting that row to correct the order also deletes the product's own details.",
    );
  }

  anomalies.push(
    "Insert anomaly: in the flat table a customer can only be recorded by inventing an order for them. " +
      "In the normalized design `customers` holds them with no order at all.",
  );

  return { differences, anomalies };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
