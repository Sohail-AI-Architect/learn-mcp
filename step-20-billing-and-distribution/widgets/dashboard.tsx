import { useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { baseCss, textFromContent, useWidgetData } from "./shared";
import { BlockRenderer, type DashboardWidget, type DrillTarget } from "./blocks";

/**
 * Step 20: the intent-driven sales dashboard.
 *
 * The server decides which blocks make up a screen (KPI card, chart, table,
 * form, report, notice) from the model's chosen intent. This shell only lays
 * them out, keeps the filter bar, and uses the standard MCP Apps bridge for
 * three interactions:
 *
 *  - drill-down: click a KPI or a bar, and the widget calls the same server
 *    tool with a narrower intent (orders, products, cities, ...);
 *  - filter/refresh: change the period or status and the server rebuilds the
 *    screen with tenant-scoped data;
 *  - model context: after each interaction the widget tells the model what the
 *    user is now looking at, so a follow-up question ("why is that down?") has
 *    the same picture the user sees.
 *
 * Every request still carries the caller's token; the widget cannot widen the
 * tenant, because the server resolves the company from the token, not from the
 * arguments sent here.
 */

type Dashboard = {
  intent: string;
  title: string;
  subtitle: string;
  filters: {
    period: string;
    period_label: string;
    date_from: string | null;
    date_to: string | null;
    status: string | null;
    customer_id: string | null;
    product_id: string | null;
    month: string | null;
  };
  widgets: DashboardWidget[];
  suggestions: string[];
  cacheScope: "private";
  generated_at: string;
};

type Result = { dashboard: Dashboard; headline: string };

const PERIODS: Array<{ value: string; label: string }> = [
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "this_quarter", label: "This quarter" },
  { value: "last_quarter", label: "Last quarter" },
  { value: "this_year", label: "This year" },
  { value: "last_year", label: "Last year" },
  { value: "all", label: "All time" },
];

type ToolArgs = Record<string, unknown>;

function argsFromFilters(dashboard: Dashboard): ToolArgs {
  const { period, date_from, date_to, status, customer_id, product_id, month } = dashboard.filters;
  return {
    intent: dashboard.intent,
    period,
    ...(date_from ? { date_from } : {}),
    ...(date_to ? { date_to } : {}),
    ...(status ? { status } : {}),
    ...(customer_id ? { customer_id } : {}),
    ...(product_id ? { product_id } : {}),
    ...(month ? { month } : {}),
  };
}

function DashboardShell() {
  const { app, error, data, setData, setError } = useWidgetData<Result>("Sales Dashboard");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const dashboard = data?.dashboard ?? null;

  const runTool = useMemo(
    () =>
      async (args: ToolArgs, describe: string): Promise<void> => {
        if (!app) return;
        setBusy(true);
        setNotice(null);
        try {
          const result = await app.callServerTool({ name: "show_sales_dashboard", arguments: args });
          if (result.isError) {
            setError(textFromContent(result.content));
            return;
          }
          if (result.structuredContent) setData(result.structuredContent as Result);
          // Tell the model what the user now sees. This is a standard MCP Apps
          // capability, and it is what makes a follow-up question work.
          await app.updateModelContext({ content: [{ type: "text", text: describe }] }).catch(() => undefined);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
          setBusy(false);
        }
      },
    [app, setData, setError],
  );

  if (error) {
    return (
      <Shell title="Sales dashboard" subtitle="Your company">
        <div className="w-state error" role="alert">
          <strong>The dashboard could not be loaded</strong>
          {error}
        </div>
      </Shell>
    );
  }

  if (!dashboard) {
    return (
      <Shell title="Sales dashboard" subtitle="Your company">
        <div className="w-state" role="status">
          <strong>Building your dashboard&hellip;</strong>
          Waiting for the host to send the tool result.
        </div>
      </Shell>
    );
  }

  const drill = (target: DrillTarget) => {
    const args: ToolArgs = {
      ...argsFromFilters(dashboard),
      intent: target.intent,
      ...(target.status ? { status: target.status } : {}),
      ...(target.customer_id ? { customer_id: target.customer_id } : {}),
      ...(target.product_id ? { product_id: target.product_id } : {}),
      ...(target.month ? { month: target.month, period: "all" } : {}),
    };
    const targetText = [target.intent.replace(/_/g, " "), target.status ? `status ${target.status}` : null, target.month ? `month ${target.month}` : null]
      .filter(Boolean)
      .join(", ");
    setNotice(`Drilled into ${targetText}.`);
    void runTool(args, `The user drilled into the sales dashboard: now showing intent "${target.intent}" for ${dashboard.filters.period_label}.`);
  };

  const changePeriod = (period: string) => {
    const args: ToolArgs = { ...argsFromFilters(dashboard), intent: dashboard.intent, period };
    delete args.status;
    delete args.month;
    void runTool(args, `The user changed the dashboard period to "${period}" on intent "${dashboard.intent}".`);
  };

  const refresh = () => {
    void runTool(argsFromFilters(dashboard), `The user refreshed the sales dashboard (intent "${dashboard.intent}", ${dashboard.filters.period_label}).`);
  };

  const createOrder = async (customerId: string, items: Array<{ product_id: string; quantity: number }>): Promise<string | null> => {
    if (!app) return "This host cannot call the order tool.";
    try {
      const result = await app.callServerTool({ name: "create_order", arguments: { customer_id: customerId, items } });
      if (result.isError) return textFromContent(result.content);
      const created = result.structuredContent as { order_id?: string; total?: number } | undefined;
      await app
        .updateModelContext({
          content: [{ type: "text", text: `The user created order ${created?.order_id ?? "(unknown)"} from the dashboard form.` }],
        })
        .catch(() => undefined);
      return created?.order_id ? `Created order ${created.order_id}.` : "Order created.";
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause);
    }
  };

  const askInChat = (text: string) => {
    if (!app) return;
    void app.sendMessage({ role: "user", content: [{ type: "text", text }] }).catch(() => undefined);
  };

  return (
    <Shell title={dashboard.title} subtitle={dashboard.subtitle}>
      <div className="toolbar" role="group" aria-label="Dashboard filters">
        <label>
          <span>Period</span>
          <select value={dashboard.filters.period} onChange={(event) => changePeriod(event.target.value)} disabled={busy}>
            {PERIODS.map((period) => (
              <option key={period.value} value={period.value}>
                {period.label}
              </option>
            ))}
          </select>
        </label>
        {dashboard.filters.status ? (
          <button
            type="button"
            className="w-btn"
            disabled={busy}
            onClick={() => {
              const args = argsFromFilters(dashboard);
              delete args.status;
              void runTool(args, `The user cleared the status filter on the sales dashboard.`);
            }}
          >
            Status: {dashboard.filters.status} &times;
          </button>
        ) : null}
        <button type="button" className="w-btn" onClick={refresh} disabled={busy}>
          {busy ? "Refreshing..." : "Refresh"}
        </button>
        <span className="w-note">{busy ? "Loading tenant-scoped data..." : `Updated ${new Date(dashboard.generated_at).toLocaleTimeString()}`}</span>
      </div>

      {notice ? <p className="w-note" role="status">{notice}</p> : null}

      <div className="blocks">
        {dashboard.widgets.map((widget, index) => (
          <BlockRenderer
            key={`${widget.type}-${widget.title}-${index}`}
            widget={widget}
            onDrill={drill}
            onCreateOrder={createOrder}
            busy={busy}
          />
        ))}
      </div>

      {dashboard.suggestions.length ? (
        <div className="w-actions follow-ups">
          <span className="w-note">Ask next:</span>
          {dashboard.suggestions.slice(0, 3).map((suggestion) => (
            <button key={suggestion} type="button" className="w-btn" onClick={() => askInChat(suggestion)}>
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
      <p className="w-sr">
        This screen was built from the caller&apos;s company only, and the data is never shared with another company.
      </p>
    </Shell>
  );
}

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="w-root">
      <div className="w-head">
        <h2 className="w-title">{title}</h2>
        <span className="w-sub">{subtitle}</span>
      </div>
      {children}
    </div>
  );
}

const css = `${baseCss}
  .blocks { display: flex; flex-direction: column; gap: 14px; }
  .block { border-top: 1px solid var(--w-border); padding-top: 10px; }
  .block:first-child { border-top: 0; padding-top: 0; }
  .block-title { margin: 0 0 6px; }
  .block-sub { margin: 0 0 8px; }
  .toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
  .toolbar label { display: flex; align-items: center; gap: 6px; font-size: var(--font-text-sm-size, 13px); color: var(--w-text-soft); }
  .toolbar select, .form-grid select, .form-grid input {
    font: inherit; padding: 6px 8px; border-radius: var(--w-radius);
    border: 1px solid var(--w-border); background: var(--w-bg); color: var(--w-text);
  }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px; }
  .kpi-card {
    display: flex; flex-direction: column; gap: 2px; text-align: left;
    padding: 10px 12px; border: 1px solid var(--w-border); border-radius: var(--w-radius);
    background: var(--w-bg-soft); color: var(--w-text); font: inherit;
  }
  .kpi-button { cursor: pointer; }
  .kpi-button:hover { border-color: var(--w-accent); }
  .kpi-button:focus-visible { outline: 2px solid var(--w-accent); outline-offset: 2px; }
  .kpi-label { font-size: var(--font-text-sm-size, 13px); color: var(--w-text-soft); }
  .kpi-value { font-size: var(--font-heading-sm-size, 18px); font-weight: var(--font-weight-semibold, 600); }
  .kpi-value.positive { color: var(--w-success); }
  .kpi-value.warning { color: var(--color-text-warning, #a15c00); }
  .kpi-value.negative { color: var(--w-danger); }
  .kpi-detail { font-size: var(--font-text-sm-size, 12px); color: var(--w-text-soft); }
  .bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  .bar-hit {
    display: grid; grid-template-columns: minmax(90px, max-content) 1fr minmax(70px, max-content);
    align-items: center; gap: 10px; width: 100%; padding: 4px; border: 0; border-radius: var(--w-radius);
    background: transparent; color: var(--w-text); font: inherit; text-align: left;
  }
  button.bar-hit { cursor: pointer; }
  button.bar-hit:hover, button.bar-hit:focus-visible { background: var(--w-bg-soft); outline: none; }
  .bar-label { color: var(--w-text-soft); font-size: var(--font-text-sm-size, 13px); overflow-wrap: anywhere; }
  .bar-track { height: 10px; background: var(--w-bg-soft); border: 1px solid var(--w-border); border-radius: 999px; overflow: hidden; }
  .bar-fill { display: block; height: 100%; background: var(--w-accent); }
  .bar-value { text-align: right; font-variant-numeric: tabular-nums; }
  .table-wrap { overflow-x: auto; }
  .data-table { width: 100%; border-collapse: collapse; font-size: var(--font-text-sm-size, 13px); }
  .data-table th, .data-table td { padding: 6px 8px; border-bottom: 1px solid var(--w-border); text-align: left; white-space: nowrap; }
  .data-table th { color: var(--w-text-soft); font-weight: var(--font-weight-medium, 500); }
  .data-table .right { text-align: right; font-variant-numeric: tabular-nums; }
  .form-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; align-items: end; margin-bottom: 10px; }
  .form-grid label { display: flex; flex-direction: column; gap: 4px; font-size: var(--font-text-sm-size, 13px); color: var(--w-text-soft); }
  .report-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; margin: 0 0 8px; }
  .report-grid dt { color: var(--w-text-soft); font-size: var(--font-text-sm-size, 12px); }
  .report-grid dd { margin: 2px 0 0; }
  .report-text { margin: 0 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .report-text.error { color: var(--w-danger); }
  .chip { display: inline-block; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--w-border); background: var(--w-bg-soft); font-size: 12px; }
  .notice { background: var(--w-bg-soft); border: 1px solid var(--w-border); border-radius: var(--w-radius); padding: 10px 12px; }
  .notice.warning { border-color: var(--color-border-warning, #d9a300); }
  .follow-ups { border-top: 1px solid var(--w-border); padding-top: 10px; }
`;

const root = createRoot(document.getElementById("root")!);
const style = document.createElement("style");
style.textContent = css;
document.head.appendChild(style);
root.render(<DashboardShell />);
