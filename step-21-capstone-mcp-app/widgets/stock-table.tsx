import { createRoot } from "react-dom/client";
import { baseCss, textFromContent, useWidgetData } from "./shared";

type Product = { product_id: string; sku: string; name: string; supplier_name: string; reorder_point: number; reorder_qty: number; unit_cost: number; on_hand: number };
type Payload = { products: Product[]; lowStockCount?: number };

function StockTable() {
  const { error, data } = useWidgetData<Payload>("Stock Table");
  if (error) return <Shell><div className="w-state error" role="alert"><strong>Stock could not be loaded</strong>{error}</div></Shell>;
  if (!data) return <Shell><div className="w-state" role="status"><strong>Loading stock…</strong>Waiting for the tool result.</div></Shell>;
  const products = data.products ?? [];
  return (
    <Shell>
      <div className="w-header">
        <div><p className="w-eyebrow">Stockroom Inventory</p><h1 className="w-title">Stock levels</h1><p className="w-sub">On-hand stock by product. Low-stock rows are highlighted.</p></div>
        <span className="w-badge">{products.length} products · {data.lowStockCount ?? products.filter(p=>p.on_hand<=p.reorder_point).length} low</span>
      </div>
      {products.length === 0 ? <div className="w-state"><strong>No products</strong>No inventory products found for this company.</div> : (
        <div className="w-scroll" style={{padding:"0 18px 18px"}}>
          <table className="w-table">
            <thead><tr><th>SKU</th><th>Product</th><th>Supplier</th><th>On hand</th><th>Reorder point</th><th>Reorder qty</th><th>Unit cost</th></tr></thead>
            <tbody>{products.map(p => {
              const low = p.on_hand <= p.reorder_point;
              return <tr key={p.product_id} style={low?{background:"var(--color-background-warning, #fff8e1)"}:undefined}>
                <td>{p.sku}</td><td><strong>{p.name}</strong></td><td>{p.supplier_name}</td>
                <td>{p.on_hand} {low && <span className="w-badge" style={{marginLeft:6}}>Low</span>}</td>
                <td>{p.reorder_point}</td><td>{p.reorder_qty}</td><td>${Number(p.unit_cost).toFixed(2)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
function Shell({children}:{children: React.ReactNode}){ return <main className="w-shell"><style>{baseCss}</style>{children}</main>; }
createRoot(document.getElementById("root")!).render(<StockTable />);
