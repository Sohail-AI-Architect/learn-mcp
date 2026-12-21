import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "pg";
import { DEMO_ORG_ID, countRows, seedTenant } from "../src/seed.ts";
import { withPgClient } from "../src/db.ts";

/**
 * Schema and multi-tenancy tests against the real `step-05-test` Postgres
 * branch. They check the design the migrations produced, not a mock of it:
 * normal forms, composite keys, constraints, and the anomalies the normalized
 * design is supposed to remove.
 *
 * Run after `npm run db:migrate:test`, with `npm run test:db`.
 */

const connectionString = process.env.TEST_DATABASE_URL ?? "";
const run = `${Date.now()}${Math.floor(Math.random() * 10000)}`;

function orgId(label: string): string {
  return `org-test-${run}-${label}`;
}

async function query<T extends Record<string, unknown>>(
  client: Client,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await client.query(sql, params);
  return result.rows as T[];
}

async function expectPgError(run: () => Promise<unknown>, code: string, what: string): Promise<void> {
  let failed = false;
  let actual: string | undefined;
  try {
    await run();
  } catch (error) {
    failed = true;
    actual = (error as { code?: string }).code;
  }
  assert.ok(failed, `${what}: the statement should have been refused`);
  assert.equal(actual, code, `${what}: expected SQLSTATE ${code}, got ${actual}`);
}

async function withTenant<T>(client: Client, org: string, work: () => Promise<T>): Promise<T> {
  await client.query("begin");
  await client.query("select set_config('app.tenant_id', $1, true)", [org]);
  try {
    const out = await work();
    await client.query("commit");
    return out;
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}


async function cleanup(client: Client, org: string): Promise<void> {
  await withTenant(client, org, async () => {
    // Children first, then the rows they point at.
    await client.query("delete from order_items where org_id = $1", [org]);
    await client.query("delete from orders where org_id = $1", [org]);
    await client.query("delete from products where org_id = $1", [org]);
    await client.query("delete from customers where org_id = $1", [org]);
    await client.query("delete from categories where org_id = $1", [org]);
  });
}

/** A complete mini company: category, customer, product, order and one line. */
async function seedMiniCompany(
  client: Client,
  org: string,
  options: { orderId?: string; quantity?: number; unitPrice?: number } = {},
): Promise<{ categoryId: string; customerId: string; productId: string; orderId: string }> {
  const categoryId = `cat-${org}`;
  const customerId = `cust-${org}`;
  const productId = `prod-${org}`;
  const orderId = options.orderId ?? `order-${org}`;

  await client.query("insert into categories (org_id, category_id, name) values ($1, $2, $3)", [
    org,
    categoryId,
    `Category ${org}`,
  ]);
  await client.query(
    "insert into customers (org_id, customer_id, name, email, city) values ($1, $2, $3, $4, $5)",
    [org, customerId, `Customer ${org}`, `${org}@example.test`, "Lahore"],
  );
  await client.query(
    "insert into products (org_id, product_id, name, category_id, list_price) values ($1, $2, $3, $4, $5)",
    [org, productId, `Product ${org}`, categoryId, 250],
  );
  await client.query(
    "insert into orders (org_id, order_id, customer_id, ordered_at) values ($1, $2, $3, $4)",
    [org, orderId, customerId, "2026-11-01"],
  );
  await client.query(
    `insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
     values ($1, $2, 1, $3, $4, $5)`,
    [org, orderId, productId, options.quantity ?? 2, options.unitPrice ?? 250],
  );
  return { categoryId, customerId, productId, orderId };
}

test("every migration is recorded in order", async () => {
  const names = await withPgClient(connectionString, async (client) => {
    const rows = await query<{ name: string }>(client, "select name from schema_migrations order by name");
    const allowed = new Set([
      "0001_flat_sales.sql",
      "0002_first_normal_form.sql",
      "0003_second_normal_form.sql",
      "0004_third_normal_form.sql",
      "0005_order_status.sql",
      "0006_connector_role.sql",
      "0007_rls.sql",
    ]);
    return rows.map((row) => row.name).filter((n) => allowed.has(n));
  });
  assert.deepEqual(names, [
    "0001_flat_sales.sql",
    "0002_first_normal_form.sql",
    "0003_second_normal_form.sql",
    "0004_third_normal_form.sql",
    "0005_order_status.sql",
    "0006_connector_role.sql",
    "0007_rls.sql",
  ]);
});

test("1NF: every cell holds one value and quantities are positive integers", async () => {
  const checked = await withPgClient(connectionString, async (client) => {
    await client.query("select set_config('app.tenant_id', $1, false)", [DEMO_ORG_ID]);
    const multi = await query<{ count: string }>(
      client,
      "select count(*) as count from staging.sales_1nf where position(',' in product_name) > 0",
    );
    const badQuantity = await query<{ count: string }>(
      client,
      "select count(*) as count from staging.sales_1nf where quantity <= 0",
    );
    const split = await query<{ expected: string; actual: string }>(
      client,
      `select
         (select coalesce(sum(cardinality(string_to_array(product_name, ','))), 0)
            from staging.flat_sales f
           -- Only the companies the 1NF migration read; companies seeded later
           -- copy flat rows without re-running the split.
           where exists (select 1 from staging.sales_1nf s where s.org_id = f.org_id)) as expected,
         (select count(*) from staging.sales_1nf) as actual`,
    );
    return { multi: Number(multi[0]?.count), bad: Number(badQuantity[0]?.count), split: split[0] };
  });

  assert.equal(checked.multi, 0, "no product cell may hold several products");
  assert.equal(checked.bad, 0, "every quantity must be a positive integer");
  assert.equal(Number(checked.split?.expected), Number(checked.split?.actual), "splitting kept every line");
});

test("2NF: order lines carry keys and line facts only", async () => {
  const columns = await withPgClient(connectionString, async (client) => {
    const rows = await query<{ column_name: string }>(
      client,
      `select column_name from information_schema.columns
       where table_schema = 'staging' and table_name = 'order_items_2nf'
       order by column_name`,
    );
    return rows.map((row) => row.column_name);
  });
  assert.deepEqual(columns, ["line_no", "order_id", "org_id", "product_id", "quantity", "unit_price"]);
});

test("3NF: category names live only in categories", async () => {
  const shape = await withPgClient(connectionString, async (client) => {
    await client.query("select set_config('app.tenant_id', $1, false)", [DEMO_ORG_ID]);
    const productColumns = await query<{ column_name: string }>(
      client,
      `select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'products' order by column_name`,
    );
    const orphanProducts = await query<{ count: string }>(
      client,
      `select count(*) as count from products p
       where not exists (
         select 1 from categories c where c.org_id = p.org_id and c.category_id = p.category_id
       )`,
    );
    const duplicateNames = await query<{ count: string }>(
      client,
      `select count(*) as count from (
         select org_id, lower(name) as name from categories group by 1, 2 having count(*) > 1
       ) d`,
    );
    return {
      columns: productColumns.map((row) => row.column_name),
      orphans: Number(orphanProducts[0]?.count),
      duplicates: Number(duplicateNames[0]?.count),
    };
  });

  assert.ok(shape.columns.includes("category_id"), "products point at a category by key");
  assert.ok(!shape.columns.includes("category"), "products must not repeat the category name");
  assert.equal(shape.orphans, 0, "every product resolves to a category");
  assert.equal(shape.duplicates, 0, "a category name appears once per company");
});

test("org_id is in every business table, primary key and foreign key", async () => {
  const tables = ["categories", "customers", "products", "orders", "order_items"];
  const missing = await withPgClient(connectionString, async (client) => {
    const rows = await query<{ table_name: string; is_nullable: string }>(
      client,
      `select table_name, is_nullable from information_schema.columns
       where table_schema = 'public' and column_name = 'org_id' and table_name = any($1::text[])`,
      [tables],
    );
    return { found: rows.map((row) => row.table_name), nullable: rows.filter((row) => row.is_nullable === "YES") };
  });
  assert.deepEqual(missing.found.sort(), [...tables].sort(), "every table carries org_id");
  assert.equal(missing.nullable.length, 0, "org_id is NOT NULL everywhere");
});

test("composite keys stop every cross-tenant reference", async () => {
  const orgA = orgId("alpha");
  const orgB = orgId("beta");

  await withPgClient(connectionString, async (client) => {
    try {
      const a = await seedMiniCompany(client, orgA, { orderId: "SO-SHARED-1" });
      await client.query("select set_config('app.tenant_id', $1, false)", [orgA]);

      // The same order id in two companies is fine: the key is (org_id, order_id).
      await seedMiniCompany(client, orgB, { orderId: "SO-SHARED-1" });

      // An order in B may not point at A's customer.
      await client.query("select set_config('app.tenant_id', $1, false)", [orgB]);
      await expectPgError(
        () =>
          client.query(
            "insert into orders (org_id, order_id, customer_id, ordered_at) values ($1, $2, $3, $4)",
            [orgB, "SO-CROSS-1", a.customerId, "2026-11-02"],
          ),
        "23503",
        "order pointing at another company's customer",
      );

      // An order line in B may not point at A's product.
      await expectPgError(
        () =>
          client.query(
            `insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
             values ($1, $2, 2, $3, 1, 250)`,
            [orgB, "SO-SHARED-1", a.productId],
          ),
        "23503",
        "order line pointing at another company's product",
      );
    } finally {
      await cleanup(client, orgA);
      await cleanup(client, orgB);
    }
  });
});

test("a customer can exist before their first order (insert anomaly fixed)", async () => {
  const org = orgId("insert");
  const counts = await withPgClient(connectionString, async (client) => {
    try {
      await client.query(
        "insert into customers (org_id, customer_id, name, email, city) values ($1, $2, $3, $4, $5)",
        [org, "cust-new", "Nadia Iqbal", "nadia.iqbal@example.test", "Sialkot"],
      );
      const row = await query<{ name: string }>(client, "select name from customers where org_id = $1", [org]);
      const orders = await query<{ count: string }>(client, "select count(*) as count from orders where org_id = $1", [org]);
      return { name: row[0]?.name, orders: Number(orders[0]?.count) };
    } finally {
      await cleanup(client, org);
    }
  });

  assert.equal(counts.name, "Nadia Iqbal");
  assert.equal(counts.orders, 0, "the customer exists without inventing a sale");
});

test("a city is stored once, so an update is one row (update anomaly fixed)", async () => {
  const org = orgId("update");
  const city = await withPgClient(connectionString, async (client) => {
    try {
      await client.query("select set_config('app.tenant_id', $1, false)", [org]);
      await seedMiniCompany(client, org);
      await client.query("update customers set city = $1 where org_id = $2", ["Islamabad", org]);
      const rows = await query<{ city: string }>(
        client,
        `select distinct c.city from orders o join customers c using (org_id, customer_id) where o.org_id = $1`,
        [org],
      );
      return rows.map((row) => row.city);
    } finally {
      await cleanup(client, org);
    }
  });

  assert.deepEqual(city, ["Islamabad"], "one update reaches every order");
});

test("deleting an order keeps the customer and the product (delete anomaly fixed)", async () => {
  const org = orgId("delete");
  const left = await withPgClient(connectionString, async (client) => {
    try {
      const company = await seedMiniCompany(client, org);
      await client.query("select set_config('app.tenant_id', $1, false)", [org]);
      await client.query("delete from order_items where org_id = $1 and order_id = $2", [org, company.orderId]);
      await client.query("delete from orders where org_id = $1 and order_id = $2", [org, company.orderId]);

      const customers = await query<{ count: string }>(client, "select count(*) as count from customers where org_id = $1", [org]);
      const products = await query<{ count: string }>(client, "select count(*) as count from products where org_id = $1", [org]);
      const orders = await query<{ count: string }>(client, "select count(*) as count from orders where org_id = $1", [org]);
      return {
        customers: Number(customers[0]?.count),
        products: Number(products[0]?.count),
        orders: Number(orders[0]?.count),
      };
    } finally {
      await cleanup(client, org);
    }
  });

  assert.equal(left.customers, 1, "the customer record survives");
  assert.equal(left.products, 1, "the product record survives");
  assert.equal(left.orders, 0);
});

test("constraints refuse bad rows, and per-company uniqueness allows shared emails", async () => {
  const orgA = orgId("rules-a");
  const orgB = orgId("rules-b");
  const sharedEmail = `shared-${run}@example.test`;

  await withPgClient(connectionString, async (client) => {
    try {
      await seedMiniCompany(client, orgA);
      await client.query("select set_config('app.tenant_id', $1, false)", [orgA]);

      await expectPgError(
        () =>
          client.query(
            `insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
             values ($1, $2, 2, $3, 0, 250)`,
            [orgA, `order-${orgA}`, `prod-${orgA}`],
          ),
        "23514",
        "quantity of zero",
      );

      await expectPgError(
        () => client.query("update products set list_price = -1 where org_id = $1", [orgA]),
        "23514",
        "negative price",
      );

      await expectPgError(
        () =>
          client.query(
            "insert into customers (org_id, customer_id, name, email, city) values ($1, $2, $3, $4, $5)",
            [orgA, "cust-dup", "Copy Cat", `${orgA}@example.test`, "Lahore"],
          ),
        "23505",
        "duplicate email in the same company",
      );

      // The same email in another company is allowed: uniqueness is per org.
      await client.query(
        "insert into customers (org_id, customer_id, name, email, city) values ($1, $2, $3, $4, $5)",
        [orgA, "cust-shared-a", "Shared Person", sharedEmail, "Lahore"],
      );
      await client.query("select set_config('app.tenant_id', $1, false)", [orgB]);
      await client.query(
        "insert into customers (org_id, customer_id, name, email, city) values ($1, $2, $3, $4, $5)",
        [orgB, "cust-shared-b", "Shared Person", sharedEmail, "Singapore"],
      );
      await client.query("select set_config('app.tenant_id', $1, false)", [orgA]);
    } finally {
      await cleanup(client, orgA);
      await cleanup(client, orgB);
    }
  });
});

test("order_items keeps the price paid when the catalog price changes", async () => {
  const org = orgId("price");
  const prices = await withPgClient(connectionString, async (client) => {
    try {
      await seedMiniCompany(client, org, { unitPrice: 200 });
      await client.query("select set_config('app.tenant_id', $1, false)", [org]);
      await client.query("update products set list_price = 300 where org_id = $1", [org]);
      const rows = await query<{ list_price: string; unit_price: string }>(
        client,
        `select p.list_price, i.unit_price
         from products p join order_items i using (org_id, product_id)
         where p.org_id = $1`,
        [org],
      );
      return rows[0];
    } finally {
      await cleanup(client, org);
    }
  });

  assert.equal(prices?.list_price, "300.00", "the catalog price is today's price");
  assert.equal(prices?.unit_price, "200.00", "the sale keeps the price that was actually paid");
});

test("the demo data has a product that was repriced, and both prices survive", async () => {
  const repriced = await withPgClient(connectionString, async (client) => {
    await client.query("select set_config('app.tenant_id', $1, false)", [DEMO_ORG_ID]);
    return query<{ name: string; list_price: string; paid: string }>(
      client,
      `select p.name, p.list_price, min(i.unit_price) as paid
       from products p join order_items i using (org_id, product_id)
       where p.org_id = $1
       group by p.name, p.list_price
       having min(i.unit_price) <> p.list_price
       order by p.name`,
      [DEMO_ORG_ID],
    );
  });

  assert.ok(repriced.length > 0, "the demo year should include a price change to demonstrate the point");
  for (const product of repriced) {
    assert.notEqual(product.paid, product.list_price);
  }
});

test("seed copies the demo dataset into a company idempotently", async () => {
  const org = orgId("seed");
  const result = await withPgClient(connectionString, async (client) => {
    try {
      const first = await seedTenant(client, org);
      const second = await seedTenant(client, org);
      const again = await countRows(client, org);
      const demo = await countRows(client, DEMO_ORG_ID);
      return { first, second, again, demo };
    } finally {
      await cleanup(client, org);
    }
  });

  assert.ok(result.first.orders > 0, "the demo company has orders to copy");
  assert.deepEqual(result.first, result.second, "a second run must not duplicate anything");
  assert.deepEqual(result.first, result.again);
  assert.equal(result.first.orders, result.demo.orders, "every demo order reached the new company");
  assert.equal(result.first.orderItems, result.demo.orderItems);
});
