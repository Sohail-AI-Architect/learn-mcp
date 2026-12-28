import { McpServer } from "@modelcontextprotocol/server";
import { AsyncLocalStorage } from "node:async_hooks";
import type { DbClient as Client } from "./db.ts";
import { z } from "zod";
import { getContext } from "./context";
import { isForbidden, requireRole } from "./identity";
import { withPgClient } from "./db";
import { ensureSeed } from "./seed";
import {
  BUSINESS_QUESTIONS,
  QUESTION_HELP,
  compareDesigns,
  runBusinessQuestion,
} from "./sales";
import { describeSchema } from "./schema";

/**
 * Builds a fresh McpServer per request. Identity, the sign-in database and the
 * business database's connection string come from the per-request context set by
 * the authenticated /mcp handler -- never from tool arguments, never from module
 * scope.
 *
 * None of the tools accepts SQL. Each one runs a query written here, with the
 * caller's company as a parameter, so the model can never read another company's
 * rows or run something expensive.
 */
export function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-05", version: "0.1.0" });

  server.registerTool(
    "list_company_members",
    {
      title: "List company members (admin only)",
      description:
        "List the members of YOUR company (name/email, role). Admin/owner only. " +
        "Use this when an admin asks who is in their company. Members get a clear forbidden error.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        members: z.array(z.object({ userId: z.string(), email: z.string().nullable(), name: z.string().nullable(), role: z.string() })),
        orgId: z.string(),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const { identity } = getContext();
        requireRole(identity, ["owner", "admin"], "list_company_members");
        const db = getDb();
        const rows = await db
          .prepare(
            `SELECT m.userId as userId, m.role as role, u.email as email, u.name as name
             FROM member m LEFT JOIN "user" u ON u.id = m.userId
             WHERE m.organizationId = ? ORDER BY m.createdAt ASC`,
          )
          .bind(identity.orgId)
          .all<{ userId: string; role: string; email: string | null; name: string | null }>();
        const members = (rows.results ?? []).map((r) => ({ userId: r.userId, email: r.email, name: r.name, role: r.role }));
        // Put the entries in the text too: hosts such as Claude show the model
        // only the text content, not structuredContent.
        const lines = members.map(
          (m) => `- ${m.name ?? "(no name)"} <${m.email ?? "no email"}> — ${m.role}`,
        );
        return {
          content: [{
            type: "text",
            text: members.length === 0
              ? "No members in your company."
              : `${members.length} member(s) in your company:\n${lines.join("\n")}`,
          }],
          structuredContent: { members, orgId: identity.orgId },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database schema",
      description:
        "Describe YOUR company's sales database design: each table, its columns and types, " +
        "primary keys, foreign keys (all of which include org_id) and check/unique constraints. " +
        "Returns no sample rows. Use this when the user asks how the data is organized, what a " +
        "table or column means, why keys look the way they do, or how the tables relate.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        tables: z.array(
          z.object({
            name: z.string(),
            columns: z.array(
              z.object({
                name: z.string(),
                type: z.string(),
                nullable: z.boolean(),
                default: z.string().nullable(),
              }),
            ),
            primaryKey: z.array(z.string()),
            unique: z.array(z.array(z.string())),
            foreignKeys: z.array(
              z.object({
                columns: z.array(z.string()),
                references: z.string(),
                referencedColumns: z.array(z.string()),
              }),
            ),
            checks: z.array(z.string()),
          }),
        ),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const tables = await withBusinessDb((client) => describeSchema(client));
        const lines: string[] = [];
        for (const table of tables) {
          lines.push(`## ${table.name}`);
          lines.push(`Columns: ${table.columns.map((c) => `${c.name} ${c.type}${c.nullable ? "" : " NOT NULL"}`).join(", ")}`);
          const asList = (v: unknown) => Array.isArray(v) ? (v as unknown[]).map(String).join(", ") : String(v ?? "");
          lines.push(`Primary key: (${asList(table.primaryKey)})`);
          if (table.unique.length > 0) {
            lines.push(`Unique: ${table.unique.map((cols) => `(${asList(cols)})`).join(", ")}`);
          }
          for (const fk of table.foreignKeys) {
            lines.push(
              `Foreign key: (${asList(fk.columns)}) -> ${fk.references}(${asList(fk.referencedColumns)})`,
            );
          }
          if (table.checks.length > 0) lines.push(`Checks: ${asList(table.checks)}`);
          lines.push("");
        }
        return {
          content: [{
            type: "text",
            text: `The sales database has ${tables.length} tables. Every table carries org_id, and every key includes it.\n\n${lines.join("\n")}`,
          }],
          structuredContent: { tables },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a business question about sales",
      description:
        `Answer one of ten named questions about YOUR company's sales, using fixed, parameterized queries ` +
        `(you never write SQL). Questions: ${BUSINESS_QUESTIONS.map((q) => `"${q}" (${QUESTION_HELP[q]})`).join("; ")}. ` +
        `Use this for any question about revenue, products, categories, customers, orders or prices. ` +
        `If the user's wording does not match one exactly, pick the closest and say which you used. ` +
        `If the company has no sales yet, the first call copies a demo year of sales into it so there is something to answer from.`,
      inputSchema: z.object({
        question: z.enum(BUSINESS_QUESTIONS),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      outputSchema: z.object({
        question: z.string(),
        seeded: z.boolean(),
        columns: z.array(z.string()),
        rows: z.array(z.record(z.string(), z.unknown())),
        note: z.string().optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ question, limit }) => {
      try {
        const { identity } = getContext();
        const result = await withBusinessDb(async (client) => {
          const seeded = await ensureSeed(client, identity.orgId);
          const answer = await runBusinessQuestion(client, identity.orgId, question, limit ?? 5);
          return { seeded, answer };
        });

        const { answer } = result;
        const table = markdownTable(answer.columns, answer.rows);
        return {
          content: [{
            type: "text",
            text:
              `${QUESTION_HELP[question]}\n\n${table}` +
              (result.seeded
                ? "\n\nThis company had no sales yet, so a demo year of sales was copied into it first."
                : ""),
          }],
          structuredContent: {
            question,
            seeded: result.seeded,
            columns: answer.columns,
            rows: answer.rows,
            ...(answer.note ? { note: answer.note } : {}),
          },
        };
      } catch (error) { return failure(error); }
    },
  );

  server.registerTool(
    "compare_designs",
    {
      title: "Compare the flat spreadsheet with the normalized design",
      description:
        "Run the same measurements against YOUR company's original flat spreadsheet (staging.flat_sales) " +
        "and the normalized 3NF tables, and return the exact numeric differences plus the anomalies they " +
        "cause (one cell holding several products, a customer with two cities, case-variant duplicates, " +
        "products known only from a single sale). Use this when the user asks why normalization matters, " +
        "what is wrong with the old spreadsheet, or how the two designs differ on real data.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        differences: z.array(
          z.object({
            metric: z.string(),
            flat: z.union([z.number(), z.string()]),
            normalized: z.union([z.number(), z.string()]),
            explanation: z.string(),
          }),
        ),
        anomalies: z.array(z.string()),
      }),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const { identity } = getContext();
        const result = await withBusinessDb(async (client) => {
          const seeded = await ensureSeed(client, identity.orgId);
          const comparison = await compareDesigns(client, identity.orgId);
          return { seeded, comparison };
        });

        const columns = ["metric", "flat", "normalized"];
        const rows = result.comparison.differences.map((d) => ({
          metric: d.metric,
          flat: d.flat,
          normalized: d.normalized,
        }));
        const detail = result.comparison.differences
          .map((d) => `- **${d.metric}**: flat ${formatCell(d.flat)}, normalized ${formatCell(d.normalized)} — ${d.explanation}`)
          .join("\n");
        const anomalies = result.comparison.anomalies.map((a) => `- ${a}`).join("\n");

        return {
          content: [{
            type: "text",
            text:
              `Flat spreadsheet vs normalized design for your company:\n\n${markdownTable(columns, rows)}\n\n` +
              `What each difference means:\n${detail}\n\nAnomalies:\n${anomalies}` +
              (result.seeded
                ? "\n\nThis company had no sales yet, so a demo year (flat and normalized) was copied into it first."
                : ""),
          }],
          structuredContent: result.comparison,
        };
      } catch (error) { return failure(error); }
    },
  );

  return server;
}

// --- Per-request resources (set by the /mcp handler, never from module scope) ---

type RequestResources = { d1: D1Database; databaseUrl: string };

const resourceStorage = new AsyncLocalStorage<RequestResources>();

export function runWithDb<T>(resources: RequestResources, fn: () => T): T {
  return resourceStorage.run(resources, fn);
}

function resources(): RequestResources {
  const store = resourceStorage.getStore();
  if (!store) throw new Error("Database context is not available in this request.");
  return store;
}

function getDb(): D1Database {
  return resources().d1;
}

/**
 * One Postgres connection per tool call, closed when the call ends. The
 * connection string is the Worker secret, never a tool argument.
 */
async function withBusinessDb<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const { databaseUrl } = resources();
  if (!databaseUrl) {
    throw new Error(
      "The sales database is not configured on this server. Set the DATABASE_URL secret (cf workers secrets update DATABASE_URL).",
    );
  }
  return withPgClient(databaseUrl, work);
}

// --- Text shaping: hosts such as Claude show the model only the text content ---

function markdownTable(columns: string[], rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "No rows for this question.";
  const header = `| ${columns.join(" | ")} |`;
  const separator = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows
    .slice(0, 20)
    .map((row) => `| ${columns.map((column) => formatCell(row[column])).join(" | ")} |`);
  return [header, separator, ...body].join("\n");
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

function failure(error: unknown) {
  if (isForbidden(error)) {
    return { isError: true as const, content: [{ type: "text" as const, text: (error as Error).message }] };
  }
  const message = error instanceof Error && /not configured|No Postgres/i.test(error.message)
    ? "The database is not configured for this environment."
    : "The service is temporarily unavailable. Retry the request.";
  return { isError: true as const, content: [{ type: "text" as const, text: `The tool failed: ${message}` }] };
}
