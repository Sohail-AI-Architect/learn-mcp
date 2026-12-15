import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { baseCss, formatMoney, textFromContent, useWidgetData } from "./shared";

type Customer = { customer_id: string; name: string };
type Product = { product_id: string; name: string; list_price: number };

type Options = { customers: Customer[]; products: Product[] };
type CreatedOrder = { order_id: string; status: string; item_count: number; total: number };
type Line = { key: number; product_id: string; quantity: number };

let lineKey = 0;

function OrderForm() {
  const { app, error, data, setError } = useWidgetData<Options>("Order Form");
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<CreatedOrder | null>(null);
  const ids = { customer: useId(), quantity: useId() };

  // Start from the first customer and product each time a fresh result arrives.
  useEffect(() => {
    if (!data) return;
    setCustomerId(data.customers[0]?.customer_id ?? "");
    setLines(data.products[0] ? [{ key: lineKey++, product_id: data.products[0].product_id, quantity: 1 }] : []);
    setCreated(null);
  }, [data]);

  const products = new Map((data?.products ?? []).map((product) => [product.product_id, product]));
  const estimated = lines.reduce((sum, line) => sum + (products.get(line.product_id)?.list_price ?? 0) * line.quantity, 0);

  function updateLine(key: number, patch: Partial<Line>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function addLine() {
    const product = data?.products[0];
    if (!product) return;
    setLines((current) => [...current, { key: lineKey++, product_id: product.product_id, quantity: 1 }]);
  }

  function removeLine(key: number) {
    setLines((current) => current.filter((line) => line.key !== key));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!app || submitting) return;
    const items = lines
      .filter((line) => line.product_id)
      .map((line) => ({ product_id: line.product_id, quantity: Math.max(1, Math.trunc(line.quantity)) }));
    if (!customerId) {
      setError("Choose a customer first.");
      return;
    }
    if (items.length === 0) {
      setError("Add at least one product.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      // The host runs the call as the signed-in user, so create_order's tenant
      // and role checks still apply. The widget never holds a token.
      const result = await app.callServerTool({ name: "create_order", arguments: { customer_id: customerId, items } });
      if (result.isError) {
        setError(textFromContent(result.content));
        return;
      }
      setCreated(result.structuredContent as CreatedOrder);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  }

  if (error) {
    return (
      <Shell>
        <div className="w-state error" role="alert">
          <strong>Order not created</strong>
          {error}
        </div>
        <div className="w-actions">
          <button type="button" className="w-btn" onClick={() => setError(null)}>
            Back to the form
          </button>
        </div>
      </Shell>
    );
  }

  if (!data) {
    return (
      <Shell>
        <div className="w-state" role="status">
          <strong>Loading the form…</strong>
          Waiting for the host to send customers and products.
        </div>
      </Shell>
    );
  }

  if (data.customers.length === 0 || data.products.length === 0) {
    return (
      <Shell>
        <div className="w-state" role="status">
          <strong>The form needs data</strong>
          Add at least one customer and one product to your company, then ask for the form again.
        </div>
      </Shell>
    );
  }

  if (created) {
    return (
      <Shell>
        <div className="created" role="status">
          <strong>Order {created.order_id} created</strong>
          <p>
            {created.item_count} item{created.item_count === 1 ? "" : "s"} · {formatMoney(created.total)} · {created.status}
          </p>
        </div>
        <div className="w-actions">
          <button type="button" className="w-btn primary" onClick={() => setCreated(null)}>
            Create another order
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <form onSubmit={submit}>
        <label className="field-label" htmlFor={ids.customer}>Customer</label>
        <select
          id={ids.customer}
          className="field"
          value={customerId}
          onChange={(event) => setCustomerId(event.target.value)}
          required
        >
          {data.customers.map((customer) => (
            <option key={customer.customer_id} value={customer.customer_id}>{customer.name}</option>
          ))}
        </select>

        <fieldset className="lines">
          <legend className="field-label">Products</legend>
          {lines.map((line, index) => (
            <div className="line" key={line.key}>
              <label className="w-sr" htmlFor={`${ids.quantity}-p-${line.key}`}>Product {index + 1}</label>
              <select
                id={`${ids.quantity}-p-${line.key}`}
                className="field product"
                value={line.product_id}
                onChange={(event) => updateLine(line.key, { product_id: event.target.value })}
              >
                {data.products.map((product) => (
                  <option key={product.product_id} value={product.product_id}>
                    {product.name} — {formatMoney(product.list_price)}
                  </option>
                ))}
              </select>
              <label className="w-sr" htmlFor={`${ids.quantity}-q-${line.key}`}>Quantity for product {index + 1}</label>
              <input
                id={`${ids.quantity}-q-${line.key}`}
                className="field qty"
                type="number"
                min={1}
                max={1000}
                step={1}
                value={line.quantity}
                onChange={(event) => updateLine(line.key, { quantity: Number(event.target.value) })}
              />
              <button
                type="button"
                className="w-btn remove"
                onClick={() => removeLine(line.key)}
                disabled={lines.length === 1}
                aria-label={`Remove product ${index + 1}`}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="w-actions">
            <button type="button" className="w-btn" onClick={addLine}>Add product</button>
          </div>
        </fieldset>

        <p className="w-note estimate">Estimated total: {formatMoney(estimated)}</p>
        <div className="w-actions">
          <button type="submit" className="w-btn primary" disabled={submitting || !app}>
            {submitting ? "Creating…" : "Create order"}
          </button>
          <span className="w-note">Runs create_order as you, with the server's checks.</span>
        </div>
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <style>{baseCss + FORM_CSS}</style>
      <section className="w-root" aria-label="New order">
        <div className="w-head">
          <h2 className="w-title">New order</h2>
          <span className="w-sub">Stockroom</span>
        </div>
        {children}
      </section>
    </>
  );
}

const FORM_CSS = `
  .field-label { display: block; margin: 10px 0 4px; font-size: var(--font-text-sm-size, 13px); font-weight: var(--font-weight-medium, 500); }
  .field {
    font: inherit;
    color: var(--w-text);
    background: var(--w-bg);
    border: 1px solid var(--w-border);
    border-radius: var(--w-radius);
    padding: 7px 9px;
    width: 100%;
  }
  .field:focus-visible { outline: 2px solid var(--w-accent); outline-offset: 1px; }
  fieldset.lines { border: 0; padding: 0; margin: 6px 0 0; }
  .line { display: grid; grid-template-columns: 1fr 84px auto; gap: 8px; align-items: center; margin-bottom: 8px; }
  .line .qty { text-align: right; }
  .line .remove { white-space: nowrap; }
  .estimate { margin: 4px 0 0; font-variant-numeric: tabular-nums; }
  .created { background: var(--w-bg-soft); border: 1px solid var(--w-border); border-radius: var(--w-radius); padding: 12px; }
  .created p { margin: 6px 0 0; color: var(--w-text-soft); }
  @media (max-width: 420px) { .line { grid-template-columns: 1fr 72px; } .line .remove { grid-column: 1 / -1; justify-self: start; } }
`;

createRoot(document.getElementById("root")!).render(<OrderForm />);
