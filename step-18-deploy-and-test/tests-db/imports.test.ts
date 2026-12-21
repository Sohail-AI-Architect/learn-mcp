import test from "node:test";
import assert from "node:assert/strict";
import { withPgClient, forTenant } from "../src/db.ts";
import { processImportBatch, markImportRowsFailedFromDlq, type ImportBatchMessage } from "../src/imports.ts";

function mustEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required for DB tests`);
  return v;
}

const adminUrl = mustEnv("TEST_DATABASE_URL");
const dedicatedAdminUrl = mustEnv("TEST_DATABASE_URL_DEDICATED");

function makeD1(memberRole: string | null) {
  return {
    prepare(sql: string) {
      const s = sql.toLowerCase();
      return {
        bind(...args: any[]) {
          return {
            async first<T>() {
              if (s.includes("from member") && s.includes("organizationid") && s.includes("userid")) {
                if (!memberRole) return null as T;
                return { role: memberRole } as T;
              }
              if (s.includes("select activeorganizationid")) {
                return (memberRole ? { orgId: args[1] ?? null } : null) as T;
              }
              return null as T;
            },
            async all<T>() { return { results: [] as T[] }; },
            async run() { return { success: true }; },
          };
        },
      };
    },
  } as unknown as D1Database;
}

async function seedOrg(orgId: string, importId: string, userId: string) {
  await withPgClient(adminUrl, async (client) => {
    await client.query(`insert into tenants (org_id, tier, database_binding) values ($1,'shared','HYPERDRIVE') on conflict (org_id) do nothing`, [orgId]);
    await forTenant(client, { orgId }, async (tx) => {
      await tx.query(`delete from order_items where org_id=$1 and order_id like $2`, [orgId, `IMP-${importId}-%`]);
      await tx.query(`delete from orders where org_id=$1 and order_id like $2`, [orgId, `IMP-${importId}-%`]);
      await tx.query(`delete from order_import_rows where org_id=$1 and import_id=$2`, [orgId, importId]);
      await tx.query(`delete from order_imports where org_id=$1 and import_id=$2`, [orgId, importId]);
      await tx.query(`insert into customers (org_id, customer_id, name, email, city) values ($1,'C1','Acme Buyer','buyer@example.com','Lahore') on conflict do nothing`, [orgId]);
      await tx.query(`insert into categories (org_id, category_id, name) values ($1,'CAT1','General') on conflict do nothing`, [orgId]);
      await tx.query(`insert into products (org_id, product_id, name, category_id, list_price) values ($1,'P1','Widget','CAT1',10.00) on conflict do nothing`, [orgId]);
      await tx.query(`insert into order_imports (org_id, import_id, user_id, status, total_rows, processed_rows, failed_rows)
        values ($1,$2,$3,'queued',2,0,0)`, [orgId, importId, userId]);
    });
  });
}

test("import consumer is idempotent and refuses remaining batches after member removal", async () => {
  const orgA = "org_queue_a";
  const orgB = "org_queue_b";
  const importId = "imp_test_remove";
  const userA = "user_queue_a";
  await seedOrg(orgA, importId, userA);
  // orgB exists for isolation check
  await withPgClient(adminUrl, async (client) => {
    await client.query(`insert into tenants (org_id, tier, database_binding) values ($1,'shared','HYPERDRIVE') on conflict (org_id) do nothing`, [orgB]);
  });

  const msg1: ImportBatchMessage = {
    envelope: { orgId: orgA, userId: userA, requestId: "req1" },
    importId,
    rows: [{ rowNumber: 1, customer_id: "C1", product_id: "P1", quantity: 2 }],
  };
  const msg2: ImportBatchMessage = {
    envelope: { orgId: orgA, userId: userA, requestId: "req2" },
    importId,
    rows: [{ rowNumber: 2, customer_id: "C1", product_id: "P1", quantity: 3 }],
  };

  const envAllow = { DB: makeD1("member"), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };
  const envRemoved = { DB: makeD1(null), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } };

  const r1 = await processImportBatch(envAllow as any, msg1);
  assert.equal(r1.ok, 1);
  assert.equal(r1.failed, 0);

  // duplicate delivery of same batch => no duplicate order/row
  const r1b = await processImportBatch(envAllow as any, msg1);
  assert.equal(r1b.ok + r1b.failed, 0); // skipped as already recorded

  // member removed mid-import => remaining batch refused, not written
  const r2 = await processImportBatch(envRemoved as any, msg2);
  assert.equal(r2.refused ? 1 : 0, 1);

  const counts = await withPgClient(adminUrl, async (client) =>
    forTenant(client, { orgId: orgA }, async (tx) => {
      const orders = await tx.query(`select count(*)::int as n from orders where org_id=$1 and order_id like 'IMP-${importId}-%'`, [orgA]);
      const rows = await tx.query(`select row_number, status, error from order_import_rows where org_id=$1 and import_id=$2 order by row_number`, [orgA, importId]);
      const imp = await tx.query(`select status from order_imports where org_id=$1 and import_id=$2`, [orgA, importId]);
      return { orderCount: Number((orders.rows[0] as any).n), rows: rows.rows as any[], status: String((imp.rows[0] as any).status) };
    })
  );
  assert.equal(counts.orderCount, 1, "only first batch row should be written");
  assert.equal(counts.rows.find((r:any)=>Number(r.row_number)===1)?.status, "ok");
  assert.equal(counts.rows.find((r:any)=>Number(r.row_number)===2)?.status, "failed");
  assert.match(String(counts.rows.find((r:any)=>Number(r.row_number)===2)?.error ?? ""), /no longer a member|refused/i);
  assert.equal(counts.status, "refused");

  // tenant isolation: orgB sees nothing
  const b = await withPgClient(adminUrl, async (client) =>
    forTenant(client, { orgId: orgB }, async (tx) => {
      const rows = await tx.query(`select count(*)::int as n from order_import_rows where org_id=$1`, [orgB]);
      return Number((rows.rows[0] as any).n);
    })
  );
  assert.equal(b, 0);
});

test("DLQ handler marks batch rows failed", async () => {
  const orgId = "org_queue_dlq";
  const importId = "imp_dlq_1";
  const userId = "user_dlq";
  await seedOrg(orgId, importId, userId);
  const msg: ImportBatchMessage = {
    envelope: { orgId, userId, requestId: "req_dlq" },
    importId,
    rows: [{ rowNumber: 1, customer_id: "C1", product_id: "P1", quantity: 1 }],
  };
  await markImportRowsFailedFromDlq({ DB: makeD1("member"), HYPERDRIVE: { connectionString: adminUrl }, HYPERDRIVE_DEDICATED: { connectionString: dedicatedAdminUrl } } as any, msg, "Import batch moved to dead-letter queue after repeated failures.");
  const row = await withPgClient(adminUrl, async (client) =>
    forTenant(client, { orgId }, async (tx) => {
      const r = await tx.query(`select status, error from order_import_rows where org_id=$1 and import_id=$2 and row_number=1`, [orgId, importId]);
      return r.rows[0] as any;
    })
  );
  assert.equal(row.status, "failed");
  assert.match(String(row.error), /dead-letter/i);
});
