import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { baseCss, formatMoney, useWidgetData } from "./shared";

type StatusRow = { status: string; orders: number; revenue: number };
type ProductRow = { product_id: string; product: string; units: number; revenue: number };

type Summary = {
  order_count: number;
  revenue: number;
  average_order_value: number;
  by_status: StatusRow[];
  top_products: ProductRow[];
};

function SalesChart() {
  const { error, data } = useWidgetData<Summary>("Sales Chart");

  if (error) {
    return (
      <Shell>
        <div className="w-state error" role="alert">
          <strong>Sales could not be loaded</strong>
          {error}
        </div>
      </Shell>
    );
  }

  if (!data) {
    return (
      <Shell>
        <div className="w-state" role="status">
          <strong>Loading sales…</strong>
          Waiting for the host to send the tool result.
        </div>
      </Shell>
    );
  }

  if (data.order_count === 0 && data.top_products.length === 0) {
    return (
      <Shell>
        <div className="w-state" role="status">
          <strong>No sales in this period</strong>
          Try a wider date range, or create an order first.
        </div>
      </Shell>
    );
  }

  const maxStatus = Math.max(1, ...data.by_status.map((row) => row.orders));
  const maxProduct = Math.max(1, ...data.top_products.map((row) => row.revenue));

  return (
    <Shell>
      <div className="kpis">
        <Kpi label="Revenue" value={formatMoney(data.revenue)} />
        <Kpi label="Orders" value={String(data.order_count)} />
        <Kpi label="Average order" value={formatMoney(data.average_order_value)} />
      </div>

      <h3 className="w-title section">Orders by status</h3>
      {data.by_status.length === 0 ? (
        <p className="w-note">No orders in this period.</p>
      ) : (
        <ul className="bars" aria-label="Orders by status">
          {data.by_status.map((row) => (
            <li key={row.status}>
              <span className="bar-label">{row.status}</span>
              <span className="bar-track" aria-hidden="true">
                <span className="bar-fill" style={{ width: `${Math.round((row.orders / maxStatus) * 100)}%` }} />
              </span>
              <span className="bar-value">
                {row.orders} order{row.orders === 1 ? "" : "s"} · {formatMoney(row.revenue)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="w-title section">Top products by revenue</h3>
      {data.top_products.length === 0 ? (
        <p className="w-note">No product revenue in this period.</p>
      ) : (
        <ul className="bars" aria-label="Top products by revenue">
          {data.top_products.map((row) => (
            <li key={row.product_id}>
              <span className="bar-label">{row.product}</span>
              <span className="bar-track" aria-hidden="true">
                <span className="bar-fill alt" style={{ width: `${Math.round((row.revenue / maxProduct) * 100)}%` }} />
              </span>
              <span className="bar-value">
                {formatMoney(row.revenue)} · {row.units} unit{row.units === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <style>{baseCss + SALES_CSS}</style>
      <section className="w-root" aria-label="Sales summary">
        <div className="w-head">
          <h2 className="w-title">Sales summary</h2>
          <span className="w-sub">Your company</span>
        </div>
        {children}
      </section>
    </>
  );
}

const SALES_CSS = `
  .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-bottom: 6px; }
  .kpi { background: var(--w-bg-soft); border: 1px solid var(--w-border); border-radius: var(--w-radius); padding: 8px 10px; }
  .kpi-label { color: var(--w-text-soft); font-size: var(--font-text-xs-size, 12px); }
  .kpi-value { font-size: var(--font-heading-sm-size, 16px); font-weight: var(--font-weight-semibold, 600); font-variant-numeric: tabular-nums; }
  .section { margin: 14px 0 6px; font-size: var(--font-text-md-size, 14px); }
  ul.bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  ul.bars li { display: grid; grid-template-columns: minmax(70px, 28%) 1fr auto; align-items: center; gap: 8px; font-size: var(--font-text-sm-size, 13px); }
  .bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar-track { display: block; height: 10px; border-radius: 999px; background: var(--w-bg-soft); border: 1px solid var(--w-border); overflow: hidden; }
  .bar-fill { display: block; height: 100%; background: var(--w-accent); }
  .bar-fill.alt { background: var(--w-success); }
  .bar-value { color: var(--w-text-soft); font-variant-numeric: tabular-nums; white-space: nowrap; }
  @media (max-width: 460px) {
    .kpis { grid-template-columns: 1fr; }
    ul.bars li { grid-template-columns: 1fr; gap: 2px; }
  }
`;

createRoot(document.getElementById("root")!).render(<SalesChart />);
