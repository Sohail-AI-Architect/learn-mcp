import type { DbClient as Client } from "./db.ts";
import { forTenant, withPgClient } from "./db.ts";
import { resolveTenant } from "./tenant.ts";
import type { TenantEnvelope } from "./tenant.ts";

export type ImportBatchMessage = {
  envelope: TenantEnvelope;
  importId: string;
  /** 1-based row numbers from the original CSV (excluding header). */
  rows: Array<{ rowNumber: number; customer_id: string; product_id: string; quantity: number; raw?: string }>;
};

export type ImportStatus = "queued" | "processing" | "completed" | "completed_with_errors" | "refused" | "failed";

export type ImportDbEnv = {
  HYPERDRIVE: { connectionString: string };
  HYPERDRIVE_DEDICATED: { connectionString: string };
  DB: D1Database;
};

export function parseOrdersCsv(csvText: string): { rows: Array<{ rowNumber: number; customer_id: string; product_id: string; quantity: number; raw: string }>; errors: Array<{ rowNumber: number; error: string; raw: string }> } {
  const lines = csvText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0) throw new Error("CSV is empty. Provide a header row and at least one data row.");
  const header = lines[0].split(",").map((s) => s.trim().toLowerCase());
  const expected = ["customer_id", "product_id", "quantity"];
  if (header.length !== expected.length || !expected.every((v, i) => header[i] === v)) {
    throw new Error(`Invalid CSV header. Expected exactly: ${expected.join(",")}`);
  }
  const rows: Array<{ rowNumber: number; customer_id: string; product_id: string; quantity: number; raw: string }> = [];
  const errors: Array<{ rowNumber: number; error: string; raw: string }> = [];
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i];
    const rowNumber = i; // 1-based data row number
    const cols = raw.split(",").map((s) => s.trim());
    if (cols.length !== 3) {
      errors.push({ rowNumber, error: "Expected 3 columns: customer_id,product_id,quantity", raw });
      continue;
    }
    const [customer_id, product_id, quantityStr] = cols;
    const quantity = Number(quantityStr);
    if (!customer_id) { errors.push({ rowNumber, error: "customer_id is required", raw }); continue; }
    if (!product_id) { errors.push({ rowNumber, error: "product_id is required", raw }); continue; }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      errors.push({ rowNumber, error: "quantity must be an integer between 1 and 1000", raw });
      continue;
    }
    rows.push({ rowNumber, customer_id, product_id, quantity, raw });
  }
  return { rows, errors };
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function getConnectionStringForOrg(env: ImportDbEnv, orgId: string): Promise<string> {
  // Tenant mapping lives in the shared Postgres database.
  const shared = env.HYPERDRIVE.connectionString;
  if (!shared) throw new Error("HYPERDRIVE is not configured.");
  return withPgClient(shared, async (client) => {
    const r = await client.query(
      "select tier, database_binding from tenants where org_id = $1 limit 1",
      [orgId],
    );
    const row = r.rows[0] as { tier?: string; database_binding?: string } | undefined;
    if (!row) throw new Error(`Unknown tenant for org ${orgId}.`);
    const binding = row.database_binding === "HYPERDRIVE_DEDICATED" ? env.HYPERDRIVE_DEDICATED : env.HYPERDRIVE;
    const cs = (binding as { connectionString?: string } | undefined)?.connectionString;
    if (!cs) throw new Error(`Database binding ${row.database_binding} is not configured.`);
    return cs;
  });
}

async function ensureImportOwnedByOrg(client: Client, orgId: string, importId: string): Promise<boolean> {
  const r = await client.query(
    "select import_id from order_imports where org_id = $1 and import_id = $2",
    [orgId, importId],
  );
  return (r.rowCount ?? 0) > 0;
}

async function markImportStatus(client: Client, orgId: string, importId: string, status: ImportStatus, note?: string): Promise<void> {
  await client.query(
    `update order_imports
     set status = $3,
         note = coalesce($4, note),
         updated_at = now(),
         finished_at = case when $3::text in ('completed','completed_with_errors','refused','failed') then now() else finished_at end
     where org_id = $1 and import_id = $2`,
    [orgId, importId, status, note ?? null],
  );
}

async function refreshImportCounters(client: Client, orgId: string, importId: string): Promise<{ processed: number; failed: number; total: number; status: string }> {
  const counts = await client.query(
    `select
       count(*) filter (where status = 'ok')::int as ok_rows,
       count(*) filter (where status = 'failed')::int as failed_rows,
       count(*)::int as done_rows
     from order_import_rows where org_id = $1 and import_id = $2`,
    [orgId, importId],
  );
  const imp = await client.query(
    `select total_rows, status from order_imports where org_id = $1 and import_id = $2`,
    [orgId, importId],
  );
  const okRows = Number(counts.rows[0]?.ok_rows ?? 0);
  const failedRows = Number(counts.rows[0]?.failed_rows ?? 0);
  const doneRows = Number(counts.rows[0]?.done_rows ?? 0);
  const totalRows = Number(imp.rows[0]?.total_rows ?? 0);
  const currentStatus = String(imp.rows[0]?.status ?? "processing");
  let nextStatus: ImportStatus = currentStatus as ImportStatus;
  if (currentStatus !== "refused" && currentStatus !== "failed") {
    if (doneRows >= totalRows && totalRows > 0) {
      nextStatus = failedRows > 0 ? "completed_with_errors" : "completed";
    } else {
      nextStatus = "processing";
    }
  }
  await client.query(
    `update order_imports
     set processed_rows = $3, failed_rows = $4, status = $5, updated_at = now(),
         finished_at = case when $5::text in ('completed','completed_with_errors','refused','failed') then now() else finished_at end
     where org_id = $1 and import_id = $2`,
    [orgId, importId, okRows, failedRows, nextStatus],
  );
  return { processed: okRows, failed: failedRows, total: totalRows, status: nextStatus };
}

export async function recordImportRowFailure(
  env: ImportDbEnv,
  envelope: TenantEnvelope,
  importId: string,
  rowNumber: number,
  error: string,
): Promise<void> {
  const connectionString = await getConnectionStringForOrg(env, envelope.orgId);
  await withPgClient(connectionString, async (client) => {
    await forTenant(client, { orgId: envelope.orgId }, async (tx) => {
      await tx.query(
        `insert into order_import_rows (org_id, import_id, row_number, status, error)
         values ($1,$2,$3,'failed',$4)
         on conflict (org_id, import_id, row_number) do nothing`,
        [envelope.orgId, importId, rowNumber, error.slice(0, 500)],
      );
      await refreshImportCounters(tx, envelope.orgId, importId);
    });
  });
}

export async function processImportBatch(
  env: ImportDbEnv,
  msg: ImportBatchMessage,
): Promise<{ ok: number; failed: number; refused?: string }> {
  const { envelope, importId, rows } = msg;
  const connectionString = await getConnectionStringForOrg(env, envelope.orgId);

  // Re-check authority: the user who started the import must still be a member
  // of the same company with a role allowed to import orders.
  const tenant = await resolveTenant(env.DB, env.HYPERDRIVE.connectionString, {
    sub: envelope.userId,
    org_id: envelope.orgId,
  }).catch(() => null);

  if (!tenant || !["owner", "admin", "member"].includes(tenant.role)) {
    const reason = !tenant
      ? "Import refused: the user who started this import is no longer a member of this company."
      : `Import refused: role '${tenant.role}' may not import orders.`;
    await withPgClient(connectionString, async (client) => {
      await forTenant(client, { orgId: envelope.orgId }, async (tx) => {
        if (!(await ensureImportOwnedByOrg(tx, envelope.orgId, importId))) return;
        for (const row of rows) {
          await tx.query(
            `insert into order_import_rows (org_id, import_id, row_number, status, error)
             values ($1,$2,$3,'failed',$4)
             on conflict (org_id, import_id, row_number) do nothing`,
            [envelope.orgId, importId, row.rowNumber, reason],
          );
        }
        await markImportStatus(tx, envelope.orgId, importId, "refused", reason);
        await refreshImportCounters(tx, envelope.orgId, importId);
      });
    });
    return { ok: 0, failed: rows.length, refused: reason };
  }

  // Also refuse if the import itself was already marked refused/failed.
  const precheck = await withPgClient(connectionString, async (client) =>
    forTenant(client, { orgId: envelope.orgId }, async (tx) => {
      const r = await tx.query(
        "select status from order_imports where org_id=$1 and import_id=$2",
        [envelope.orgId, importId],
      );
      return (r.rows[0] as { status?: string } | undefined)?.status ?? null;
    }),
  );
  if (precheck === "refused" || precheck === "failed") {
    return { ok: 0, failed: 0, refused: `Import already ${precheck}; skipping batch.` };
  }

  let ok = 0;
  let failed = 0;

  // Process row-by-row inside a single tenant transaction. Each row is
  // idempotent by (org_id, import_id, row_number) so a retried batch is safe.
  await withPgClient(connectionString, async (client) => {
    await forTenant(client, { orgId: envelope.orgId }, async (tx) => {
      if (!(await ensureImportOwnedByOrg(tx, envelope.orgId, importId))) {
        throw new Error("Import not found for this company.");
      }
      // mark processing
      await tx.query(
        `update order_imports set status='processing', updated_at=now()
         where org_id=$1 and import_id=$2 and status in ('queued','processing')`,
        [envelope.orgId, importId],
      );

      for (const row of rows) {
        // Idempotency: skip if this row number was already recorded.
        const existing = await tx.query(
          `select status from order_import_rows where org_id=$1 and import_id=$2 and row_number=$3`,
          [envelope.orgId, importId, row.rowNumber],
        );
        if ((existing.rowCount ?? 0) > 0) {
          // already processed (ok or failed) — do not duplicate
          continue;
        }

        try {
          // Validate referenced records exist in this tenant.
          const cust = await tx.query(
            "select customer_id from customers where org_id=$1 and customer_id=$2",
            [envelope.orgId, row.customer_id],
          );
          if (cust.rowCount !== 1) throw new Error(`Customer not found: ${row.customer_id}`);
          const prod = await tx.query(
            "select product_id, list_price::float8 as list_price from products where org_id=$1 and product_id=$2",
            [envelope.orgId, row.product_id],
          );
          if (prod.rowCount !== 1) throw new Error(`Product not found: ${row.product_id}`);
          const unitPrice = Number((prod.rows[0] as { list_price: number }).list_price);
          const orderId = `IMP-${importId}-${row.rowNumber}`;
          await tx.query(
            `insert into orders (org_id, order_id, customer_id, ordered_at, status)
             values ($1,$2,$3, now(), 'pending')
             on conflict (org_id, order_id) do nothing`,
            [envelope.orgId, orderId, row.customer_id],
          );
          await tx.query(
            `insert into order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
             values ($1,$2,1,$3,$4,$5)
             on conflict (org_id, order_id, line_no) do nothing`,
            [envelope.orgId, orderId, row.product_id, row.quantity, unitPrice],
          );
          await tx.query(
            `insert into order_import_rows (org_id, import_id, row_number, status, order_id)
             values ($1,$2,$3,'ok',$4)
             on conflict (org_id, import_id, row_number) do nothing`,
            [envelope.orgId, importId, row.rowNumber, orderId],
          );
          ok++;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await tx.query(
            `insert into order_import_rows (org_id, import_id, row_number, status, error)
             values ($1,$2,$3,'failed',$4)
             on conflict (org_id, import_id, row_number) do nothing`,
            [envelope.orgId, importId, row.rowNumber, message.slice(0, 500)],
          );
          failed++;
        }
      }

      await refreshImportCounters(tx, envelope.orgId, importId);
    });
  });

  return { ok, failed };
}

export async function markImportRowsFailedFromDlq(
  env: ImportDbEnv,
  msg: ImportBatchMessage,
  reason: string,
): Promise<void> {
  const connectionString = await getConnectionStringForOrg(env, msg.envelope.orgId);
  await withPgClient(connectionString, async (client) => {
    await forTenant(client, { orgId: msg.envelope.orgId }, async (tx) => {
      if (!(await ensureImportOwnedByOrg(tx, msg.envelope.orgId, msg.importId))) return;
      for (const row of msg.rows) {
        await tx.query(
          `insert into order_import_rows (org_id, import_id, row_number, status, error)
           values ($1,$2,$3,'failed',$4)
           on conflict (org_id, import_id, row_number) do nothing`,
          [msg.envelope.orgId, msg.importId, row.rowNumber, reason.slice(0, 500)],
        );
      }
      await refreshImportCounters(tx, msg.envelope.orgId, msg.importId);
    });
  });
}
