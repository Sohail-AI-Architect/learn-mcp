import { createRoot } from "react-dom/client";
import { baseCss, useWidgetData } from "./shared";

type Product = { product_id: string; sku: string; name: string; supplier_name: string; supplier_id: string; reorder_point: number; reorder_qty: number; unit_cost: number; on_hand: number };
type Payload = { products: Product[]; lowStock: Product[] };

function ReorderForm() {
  const { error, data } = useWidgetData<Payload>("Reorder Form");
  if (error) return <Shell><div className="w-state error" role="alert"><strong>Reorder form could not be loaded</strong>{error}</div></Shell>;
  if (!data) return <Shell><div className="w-state" role="status"><strong>Loading reorder form…</strong></div></Shell>;
  const items = (data.lowStock && data.lowStock.length ? data.lowStock : (data.products||[]).filter(p=>p.on_hand<=p.reorder_point));
  const bySupplier = new Map<string, Product[]>();
  for (const p of items) { const k = p.supplier_name || p.supplier_id; bySupplier.set(k, [...(bySupplier.get(k)||[]), p]); }
  return (
    <Shell>
      <div className="w-header"><div><p className="w-eyebrow">Stockroom Inventory</p><h1 className="w-title">Reorder form</h1><p className="w-sub">Suggested reorder lines for low-stock products. Confirm before creating a purchase order.</p></div><span className="w-badge">{items.length} suggested</span></div>
      {items.length === 0 ? <div className="w-state"><strong>Nothing to reorder</strong>All products are above reorder point.</div> : (
        <div style={{padding:"0 18px 18px", display:"grid", gap:12}}>
          {[...bySupplier.entries()].map(([supplier, rows]) => (
            <div key={supplier} style={{border:"1px solid var(--color-border, #ddd)", borderRadius:12, padding:14}}>
              <div style={{display:"flex", justifyContent:"space-between", marginBottom:8}}><strong>{supplier}</strong><span className="w-badge">{rows.length} item(s)</span></div>
              <table className="w-table"><thead><tr><th>SKU</th><th>Product</th><th>On hand</th><th>Reorder point</th><th>Suggested qty</th><th>Est. cost</th></tr></thead>
                <tbody>{rows.map(p => <tr key={p.product_id}><td>{p.sku}</td><td>{p.name}</td><td>{p.on_hand}</td><td>{p.reorder_point}</td><td>{p.reorder_qty}</td><td>${(p.reorder_qty*Number(p.unit_cost)).toFixed(2)}</td></tr>)}</tbody></table>
              <p className="w-sub" style={{marginTop:10}}>Ask: “Create a purchase order for {supplier} for these items” — the server will ask for confirmation before creating it.</p>
            </div>
          ))}
        </div>
      )}
    </Shell>
  );
}
function Shell({children}:{children: React.ReactNode}){ return <main className="w-shell"><style>{baseCss}</style>{children}</main>; }
createRoot(document.getElementById("root")!).render(<ReorderForm />);
