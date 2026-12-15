import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { baseCss, formatDate, formatMoney, textFromContent, useResetOnData, useWidgetData } from "./shared";

type Order = {
  order_id: string;
  customer_id: string;
  customer_name: string;
  ordered_at: string;
  status: string;
  item_count: number;
  total: number;
};

type OrdersPayload = {
  orders: Order[];
  nextCursor: string | null;
  hasMore: boolean;
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  paid: "Paid",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

function OrdersTable() {
  const { app, error, data, setData, setError } = useWidgetData<OrdersPayload>("Orders Table");
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // A new tool result (a fresh question) starts a new list and cursor.
  useResetOnData(data, () => setCursor(data?.nextCursor ?? null));

  async function loadMore() {
    if (!app || !cursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      // The call goes through the host, so it runs as the signed-in user with
      // the same tenant and role checks as any other call. No token in the page.
      const result = await app.callServerTool({ name: "list_orders", arguments: { cursor } });
      if (result.isError) {
        setError(textFromContent(result.content));
        return;
      }
      const page = result.structuredContent as OrdersPayload | undefined;
      if (!page) {
        setError("The next page came back empty.");
        return;
      }
      setData({ orders: [...(data?.orders ?? []), ...page.orders], nextCursor: page.nextCursor, hasMore: page.hasMore });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoadingMore(false);
    }
  }

  if (error) {
    return (
      <Shell>
        <div className="w-state error" role="alert">
          <strong>Orders could not be loaded</strong>
          {error}
        </div>
      </Shell>
    );
  }

  if (!data) {
    return (
      <Shell>
        <div className="w-state" role="status">
          <strong>Loading orders…</strong>
          Waiting for the host to send the tool result.
        </div>
      </Shell>
    );
  }

  if (data.orders.length === 0) {
    return (
      <Shell>
        <div className="w-state" role="status">
          <strong>No orders matched</strong>
          Try a different status, customer or date range.
        </div>
      </Shell>
    );
  }

  return (
    <Shell count={data.orders.length}>
      <div className="orders-scroll">
        <table className="orders">
          <caption className="w-sr">Orders for the signed-in company, newest first</caption>
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Date</th>
              <th scope="col">Customer</th>
              <th scope="col">Status</th>
              <th scope="col" className="num">Items</th>
              <th scope="col" className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.orders.map((order) => (
              <tr key={order.order_id}>
                <td className="mono">{order.order_id}</td>
                <td>{formatDate(order.ordered_at)}</td>
                <td>{order.customer_name}</td>
                <td>
                  <span className={`badge ${order.status}`}>{STATUS_LABEL[order.status] ?? order.status}</span>
                </td>
                <td className="num">{order.item_count}</td>
                <td className="num">{formatMoney(order.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.hasMore ? (
        <div className="w-actions">
          <button type="button" className="w-btn" onClick={loadMore} disabled={loadingMore || !cursor}>
            {loadingMore ? "Loading…" : "Load more orders"}
          </button>
        </div>
      ) : (
        <p className="w-note">End of the list.</p>
      )}
    </Shell>
  );
}

function Shell({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <>
      <style>{baseCss + ORDERS_CSS}</style>
      <section className="w-root" aria-label="Orders">
        <div className="w-head">
          <h2 className="w-title">Orders</h2>
          <span className="w-sub">{count === undefined ? "Your company" : `${count} shown`}</span>
        </div>
        {children}
      </section>
    </>
  );
}

const ORDERS_CSS = `
  .orders-scroll { overflow-x: auto; }
  table.orders { width: 100%; border-collapse: collapse; font-size: var(--font-text-sm-size, 13px); }
  table.orders th, table.orders td { padding: 7px 8px; border-bottom: 1px solid var(--w-border); text-align: left; white-space: nowrap; }
  table.orders th { color: var(--w-text-soft); font-weight: var(--font-weight-medium, 500); }
  table.orders td.num, table.orders th.num { text-align: right; font-variant-numeric: tabular-nums; }
  table.orders .mono { font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: .95em; }
  table.orders tbody tr:last-child td { border-bottom: 0; }
  .badge { display: inline-block; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--w-border); background: var(--w-bg-soft); font-size: .92em; }
  .badge.paid, .badge.delivered { color: var(--w-success); }
  .badge.cancelled { color: var(--w-danger); }
  .badge.pending { color: var(--w-text-soft); }
`;

createRoot(document.getElementById("root")!).render(<OrdersTable />);
