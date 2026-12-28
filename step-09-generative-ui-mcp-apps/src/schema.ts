import type { DbClient as Client } from "./db.ts";

/**
 * Reads the live design out of Postgres, so the model explains the database that
 * is actually deployed rather than a description we wrote by hand and forgot to
 * update.
 *
 * Deliberately shaped for a model's context: tables, columns, keys, links and
 * checks, and no sample rows. Rows are what the other two tools are for; putting
 * them here makes the answer longer and vaguer as the schema grows.
 */

export type ColumnInfo = {
  name: string;
  type: string;
  nullable: boolean;
  default: string | null;
};

export type ForeignKeyInfo = {
  columns: string[];
  references: string;
  referencedColumns: string[];
};

export type TableInfo = {
  name: string;
  columns: ColumnInfo[];
  primaryKey: string[];
  unique: string[][];
  foreignKeys: ForeignKeyInfo[];
  checks: string[];
};

// The production tables this step creates. schema_migrations is bootkeeping,
// and staging holds the messy spreadsheet used by compare_designs, so neither
// belongs in a description of the design.
const BUSINESS_TABLES = ["categories", "customers", "products", "orders", "order_items"];

// node-postgres normally parses text[] into a JS string array, but be defensive:
// some environments return the Postgres array literal ("{a,b}") as a string.
function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      const inner = trimmed.slice(1, -1);
      if (inner === "") return [];
      return inner.split(",").map((s) => s.trim().replace(/^"(.*)"$/, "$1"));
    }
    return trimmed ? [trimmed] : [];
  }
  return [];
}

export async function describeSchema(client: Client): Promise<TableInfo[]> {
  const columns = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    is_nullable: "YES" | "NO";
    column_default: string | null;
  }>(
    `select table_name, column_name, data_type, is_nullable, column_default
     from information_schema.columns
     where table_schema = 'public' and table_name = any($1::text[])
     order by table_name, ordinal_position`,
    [BUSINESS_TABLES],
  );

  const constraints = await client.query<{
    table_name: string;
    constraint_name: string;
    constraint_type: string;
    columns: string[];
    referenced_table: string | null;
    referenced_columns: string[] | null;
  }>(
    `select
       c.relname as table_name,
       con.conname as constraint_name,
       con.contype as constraint_type,
       (select array_agg(a.attname order by k.ord)
          from unnest(con.conkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as columns,
       ref.relname as referenced_table,
       (select array_agg(a.attname order by k.ord)
          from unnest(con.confkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) as referenced_columns
     from pg_constraint con
     join pg_class c on c.oid = con.conrelid
     join pg_namespace n on n.oid = c.relnamespace
     left join pg_class ref on ref.oid = con.confrelid
     where n.nspname = 'public' and c.relname = any($1::text[])
       and con.contype in ('p', 'u', 'f', 'c')
     order by c.relname, con.contype, con.conname`,
    [BUSINESS_TABLES],
  );

  const byTable = new Map<string, TableInfo>();
  for (const table of BUSINESS_TABLES) {
    byTable.set(table, {
      name: table,
      columns: [],
      primaryKey: [],
      unique: [],
      foreignKeys: [],
      checks: [],
    });
  }

  for (const row of columns.rows) {
    const table = byTable.get(row.table_name);
    if (!table) continue;
    table.columns.push({
      name: row.column_name,
      type: row.data_type,
      nullable: row.is_nullable === "YES",
      default: row.column_default,
    });
  }

  for (const row of constraints.rows) {
    const table = byTable.get(row.table_name);
    if (!table) continue;
    const cols = toStringArray(row.columns);
    if (row.constraint_type === "p") table.primaryKey = cols;
    else if (row.constraint_type === "u") table.unique.push(cols);
    else if (row.constraint_type === "f") {
      table.foreignKeys.push({
        columns: cols,
        references: row.referenced_table ?? "(unknown)",
        referencedColumns: toStringArray(row.referenced_columns),
      });
    } else if (row.constraint_type === "c") {
      // The constraint name is enough to explain the rule; the expression text
      // is longer and usually repeats the column names the model already has.
      table.checks.push(row.constraint_name);
    }
  }

  return BUSINESS_TABLES.map((name) => byTable.get(name) as TableInfo);
}
