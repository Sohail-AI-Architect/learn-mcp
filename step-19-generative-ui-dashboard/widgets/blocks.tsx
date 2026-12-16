import { useMemo, useState } from "react";
import { formatDate, formatMoney } from "./shared";

/**
 * Step 19: the composable widget library.
 *
 * Every block takes the same small set of props (a title, a subtitle, data and
 * an optional `onDrill` callback), so the server can compose any screen from
 * these parts and the model can pick a block by reading its description in the
 * tool schema. Blocks never fetch data themselves: the server sends already
 * tenant-scoped values, and the dashboard shell decides what to render.
 *
 * Text from the database is always rendered as React text nodes. Nothing here
 * uses dangerouslySetInnerHTML, so a customer name such as
 * `<img src=x onerror=...>` is shown as literal text and cannot run.
 */

export type DrillTarget = {
  intent: string;
  status?: string;
  customer_id?: string;
  product_id?: string;
  month?: string;
  city?: string;
};

export type KpiItem = {
  label: string;
  value: string;
  detail?: string;
  tone?: "default" | "positive" | "warning" | "negative";
  drill?: DrillTarget;
};

export type ChartPoint = {
  label: string;
  value: number;
  display: string;
  drill?: DrillTarget;
};

export type TableColumn = {
  key: string;
  label: string;
  align?: "left" | "right";
  format?: "text" | "money" | "number" | "date";
};

export type TableRow = Record<string, string | number | null>;

export type FormOption = { customer_id: string; name: string };
export type ProductOption = { product_id: string; name: string; list_price: number };
export type DraftLine = { product_id: string; name: string; quantity: number; unit_price: number };

export type OrderDraft = {
  customer_id: string | null;
  items: DraftLine[];
  updatedAt: number;
} | null;

export type ReportView = {
  report_id: string;
  year: number;
  status: string;
  current_step: string | null;
  summary_text: string | null;
  error_text: string | null;
  approved_by: string | null;
} | null;

type DrillProps = { onDrill?: (target: DrillTarget) => void; busy?: boolean };

function cellText(value: string | number | null, format: TableColumn["format"]): string {
  if (value === null || value === undefined) return "-";
  if (format === "money") return formatMoney(Number(value));
  if (format === "number") return new Intl.NumberFormat("en-US").format(Number(value));
  if (format === "date") return formatDate(String(value));
  return String(value);
}

/** KPI cards: four headline numbers, optionally clickable to drill in. */
export function KpiCards({ title, items, onDrill, busy }: { title: string; items: KpiItem[] } & DrillProps) {
  return (
    <section className="block" aria-label={title}>
      <h3 className="w-title block-title">{title}</h3>
      <div className="kpi-grid">
        {items.map((item) => {
          const body = (
            <>
              <span className="kpi-label">{item.label}</span>
              <span className={`kpi-value ${item.tone && item.tone !== "default" ? item.tone : ""}`}>{item.value}</span>
              {item.detail ? <span className="kpi-detail">{item.detail}</span> : null}
            </>
          );
          return item.drill && onDrill ? (
            <button
              key={item.label}
              type="button"
              className="kpi-card kpi-button"
              disabled={busy}
              title={`Drill into ${item.label}`}
              onClick={() => onDrill(item.drill!)}
            >
              {body}
            </button>
          ) : (
            <div key={item.label} className="kpi-card">
              {body}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Horizontal bar chart made of real buttons, so it is keyboard reachable. */
export function BarChartBlock({
  title,
  subtitle,
  unit,
  points,
  onDrill,
  busy,
}: {
  title: string;
  subtitle?: string;
  unit: "money" | "number";
  points: ChartPoint[];
} & DrillProps) {
  const max = Math.max(1, ...points.map((point) => Math.abs(point.value)));
  return (
    <section className="block" aria-label={title}>
      <h3 className="w-title block-title">{title}</h3>
      {subtitle ? <p className="w-note block-sub">{subtitle}</p> : null}
      {points.length === 0 ? (
        <p className="w-note">No data for this view.</p>
      ) : (
        <ul className="bars">
          {points.map((point) => (
            <li key={`${point.label}-${point.value}`}>
              {point.drill && onDrill ? (
                <button type="button" className="bar-hit" disabled={busy} onClick={() => onDrill(point.drill!)}>
                  <span className="bar-label">{point.label}</span>
                  <span className="bar-track" aria-hidden="true">
                    <span className="bar-fill" style={{ width: `${Math.round((Math.abs(point.value) / max) * 100)}%` }} />
                  </span>
                  <span className="bar-value">{point.display}</span>
                </button>
              ) : (
                <span className="bar-hit static">
                  <span className="bar-label">{point.label}</span>
                  <span className="bar-track" aria-hidden="true">
                    <span className="bar-fill" style={{ width: `${Math.round((Math.abs(point.value) / max) * 100)}%` }} />
                  </span>
                  <span className="bar-value">{point.display}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="w-sr">Values are in {unit === "money" ? "US dollars" : "whole numbers"}.</p>
    </section>
  );
}

/** Generic table. Column formats decide money, dates and numbers. */
export function DataTableBlock({
  title,
  subtitle,
  columns,
  rows,
  note,
}: {
  title: string;
  subtitle?: string;
  columns: TableColumn[];
  rows: TableRow[];
  note?: string;
}) {
  return (
    <section className="block" aria-label={title}>
      <h3 className="w-title block-title">{title}</h3>
      {subtitle ? <p className="w-note block-sub">{subtitle}</p> : null}
      {rows.length === 0 ? (
        <p className="w-note">No rows matched these filters.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column.key} scope="col" className={column.align === "right" ? "right" : undefined}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={String(row[columns[0]?.key ?? ""] ?? index)}>
                  {columns.map((column) => (
                    <td key={column.key} className={column.align === "right" ? "right" : undefined}>
                      {cellText(row[column.key] ?? null, column.format)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {note ? <p className="w-note">{note}</p> : null}
    </section>
  );
}

type FormLine = { key: number; product_id: string; quantity: number };
let nextKey = 0;

/**
 * Order form block. The submit button calls the server's create_order tool
 * through the host, so the signed-in user's company and role are checked again
 * on the server. The widget never receives a company id.
 */
export function OrderFormBlock({
  title,
  subtitle,
  customers,
  products,
  draft,
  onCreate,
  busy,
}: {
  title: string;
  subtitle?: string;
  customers: FormOption[];
  products: ProductOption[];
  draft: OrderDraft;
  onCreate: (customerId: string, items: Array<{ product_id: string; quantity: number }>) => Promise<string | null>;
  busy?: boolean;
}) {
  const [customerId, setCustomerId] = useState(draft?.customer_id ?? customers[0]?.customer_id ?? "");
  const [lines, setLines] = useState<FormLine[]>(() =>
    (draft?.items ?? []).map((item) => ({ key: nextKey++, product_id: item.product_id, quantity: item.quantity })),
  );
  const [productId, setProductId] = useState(products[0]?.product_id ?? "");
  const [quantity, setQuantity] = useState(1);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const priceById = useMemo(() => new Map(products.map((product) => [product.product_id, product])), [products]);
  const total = lines.reduce((sum, line) => sum + (priceById.get(line.product_id)?.list_price ?? 0) * line.quantity, 0);

  const addLine = () => {
    if (!productId || quantity < 1) return;
    setLines((current) => {
      const existing = current.find((line) => line.product_id === productId);
      if (existing) {
        return current.map((line) => (line.key === existing.key ? { ...line, quantity: line.quantity + quantity } : line));
      }
      return [...current, { key: nextKey++, product_id: productId, quantity }];
    });
    setQuantity(1);
  };

  const submit = async () => {
    if (!customerId || lines.length === 0) {
      setMessage("Choose a customer and add at least one product.");
      return;
    }
    setSubmitting(true);
    setMessage(null);
    try {
      const result = await onCreate(
        customerId,
        lines.map((line) => ({ product_id: line.product_id, quantity: line.quantity })),
      );
      setMessage(result);
      if (result) setLines([]);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="block" aria-label={title}>
      <h3 className="w-title block-title">{title}</h3>
      {subtitle ? <p className="w-note block-sub">{subtitle}</p> : null}
      <div className="form-grid">
        <label>
          <span>Customer</span>
          <select value={customerId} onChange={(event) => setCustomerId(event.target.value)} disabled={busy || submitting}>
            <option value="">Choose a customer</option>
            {customers.map((customer) => (
              <option key={customer.customer_id} value={customer.customer_id}>
                {customer.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Product</span>
          <select value={productId} onChange={(event) => setProductId(event.target.value)} disabled={busy || submitting}>
            {products.map((product) => (
              <option key={product.product_id} value={product.product_id}>
                {product.name} ({formatMoney(product.list_price)})
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Quantity</span>
          <input
            type="number"
            min={1}
            max={1000}
            value={quantity}
            disabled={busy || submitting}
            onChange={(event) => setQuantity(Math.max(1, Math.min(1000, Number(event.target.value) || 1)))}
          />
        </label>
        <button type="button" className="w-btn" onClick={addLine} disabled={busy || submitting || products.length === 0}>
          Add line
        </button>
      </div>

      {lines.length === 0 ? (
        <p className="w-note">No lines yet. Add a product above, then create the order.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" className="right">Quantity</th>
                <th scope="col" className="right">Unit price</th>
                <th scope="col" className="right">Line total</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => {
                const product = priceById.get(line.product_id);
                const price = product?.list_price ?? 0;
                return (
                  <tr key={line.key}>
                    <td>{product?.name ?? line.product_id}</td>
                    <td className="right">{line.quantity}</td>
                    <td className="right">{formatMoney(price)}</td>
                    <td className="right">{formatMoney(price * line.quantity)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="w-actions">
        <strong>Total: {formatMoney(total)}</strong>
        <button
          type="button"
          className="w-btn primary"
          onClick={submit}
          disabled={busy || submitting || lines.length === 0 || !customerId}
        >
          {submitting ? "Creating..." : "Create order"}
        </button>
      </div>
      {message ? <p className="w-note" role="status">{message}</p> : null}
    </section>
  );
}

/** Report card: a Workflow's latest recorded status, read from Neon. */
export function ReportCardBlock({
  title,
  subtitle,
  report,
  text,
}: {
  title: string;
  subtitle?: string;
  report: ReportView;
  text: string;
}) {
  if (!report) {
    return (
      <section className="block" aria-label={title}>
        <h3 className="w-title block-title">{title}</h3>
        <p className="w-note">{text}</p>
      </section>
    );
  }
  return (
    <section className="block" aria-label={title}>
      <h3 className="w-title block-title">{title}</h3>
      {subtitle ? <p className="w-note block-sub">{subtitle}</p> : null}
      <dl className="report-grid">
        <div>
          <dt>Report</dt>
          <dd>{report.report_id}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd><span className={`chip ${report.status}`}>{report.status}</span></dd>
        </div>
        <div>
          <dt>Current step</dt>
          <dd>{report.current_step ?? "-"}</dd>
        </div>
        <div>
          <dt>Approved by</dt>
          <dd>{report.approved_by ?? "not yet"}</dd>
        </div>
      </dl>
      {report.summary_text ? <p className="report-text">{report.summary_text}</p> : null}
      {report.error_text ? <p className="report-text error">{report.error_text}</p> : null}
      <p className="w-note">{text}</p>
    </section>
  );
}

/** Notice block for empty states and honest "no data yet" messages. */
export function NoticeBlock({
  title,
  text,
  tone = "default",
}: {
  title: string;
  text: string;
  tone?: "default" | "warning";
}) {
  return (
    <section className={`block notice ${tone}`} aria-label={title}>
      <h3 className="w-title block-title">{title}</h3>
      <p>{text}</p>
    </section>
  );
}

export type DashboardWidget =
  | { type: "kpi"; title: string; items: KpiItem[] }
  | { type: "chart"; title: string; subtitle?: string; unit: "money" | "number"; points: ChartPoint[] }
  | { type: "table"; title: string; subtitle?: string; columns: TableColumn[]; rows: TableRow[]; note?: string }
  | {
      type: "form";
      title: string;
      subtitle?: string;
      customers: FormOption[];
      products: ProductOption[];
      draft: OrderDraft;
    }
  | { type: "report"; title: string; subtitle?: string; report: ReportView; text: string }
  | { type: "notice"; title: string; text: string; tone?: "default" | "warning" };

/**
 * The single switch the shell uses. Adding a new block type means adding one
 * case here and one entry in the server's schema, which keeps the two sides of
 * the contract easy to compare in review.
 */
export function BlockRenderer({
  widget,
  onDrill,
  onCreateOrder,
  busy,
}: {
  widget: DashboardWidget;
  onDrill?: (target: DrillTarget) => void;
  onCreateOrder?: (customerId: string, items: Array<{ product_id: string; quantity: number }>) => Promise<string | null>;
  busy?: boolean;
}) {
  switch (widget.type) {
    case "kpi":
      return <KpiCards title={widget.title} items={widget.items} onDrill={onDrill} busy={busy} />;
    case "chart":
      return (
        <BarChartBlock
          title={widget.title}
          subtitle={widget.subtitle}
          unit={widget.unit}
          points={widget.points}
          onDrill={onDrill}
          busy={busy}
        />
      );
    case "table":
      return (
        <DataTableBlock
          title={widget.title}
          subtitle={widget.subtitle}
          columns={widget.columns}
          rows={widget.rows}
          note={widget.note}
        />
      );
    case "form":
      return (
        <OrderFormBlock
          title={widget.title}
          subtitle={widget.subtitle}
          customers={widget.customers}
          products={widget.products}
          draft={widget.draft}
          onCreate={onCreateOrder ?? (async () => "Order creation is unavailable in this host.")}
          busy={busy}
        />
      );
    case "report":
      return <ReportCardBlock title={widget.title} subtitle={widget.subtitle} report={widget.report} text={widget.text} />;
    case "notice":
      return <NoticeBlock title={widget.title} text={widget.text} tone={widget.tone} />;
    default:
      return null;
  }
}
