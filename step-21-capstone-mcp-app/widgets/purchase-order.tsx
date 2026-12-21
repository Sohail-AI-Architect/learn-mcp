import { createRoot } from "react-dom/client";
import { baseCss, useWidgetData } from "./shared";

type Item = { product_id: string; sku: string; name: string; quantity: number; unit_cost: number; line_total: number };
type PO = { po_id: string; supplier_name: string; status: string; created_at: string; note: string | null; items: Item[]; total: number };
type Payload = { found?: boolean; purchaseOrder?: PO; created?: boolean; confirmation_required?: boolean; message?: string };

function PurchaseOrderCard() {
  const { error, data } = useWidgetData<Payload>("Purchase Order");
  if (error) return <Shell><div className="w-state error" role="alert"><strong>Purchase order could not be loaded</strong>{error}</div></Shell>;
  if (!data) return <Shell><div className="w-state" role="status"><strong>Loading purchase order…</strong></div></Shell>;
  if (data.confirmation_required) return <Shell><div className="w-state"><strong>Confirmation required</strong>{data.message || "Confirm this action before it is created."}</div></Shell>;
  const po = data.purchaseOrder;
  if (!po) return <Shell><div className="w-state"><strong>Purchase order not found</strong>Check the PO ID for this company.</div></Shell>;
  return (
    <Shell>
      <div className="w-header"><div><p className="w-eyebrow">Stockroom Inventory</p><h1 className="w-title">Purchase order {po.po_id}</h1><p className="w-sub">{po.supplier_name} · {po.status} · {new Date(po.created_at).toLocaleString()}</p></div><span className="w-badge">{po.status}</span></div>
      {po.note && <p style={{padding:"0 18px"}} className="w-sub">Note: {po.note}</p>}
      <div className="w-scroll" style={{padding:"0 18px 18px"}}>
        <table className="w-table"><thead><tr><th>SKU</th><th>Product</th><th>Qty</th><th>Unit cost</th><th>Line total</th></tr></thead>
          <tbody>{po.items.map(it => <tr key={it.product_id}><td>{it.sku}</td><td>{it.name}</td><td>{it.quantity}</td><td>${Number(it.unit_cost).toFixed(2)}</td><td>${Number(it.line_total).toFixed(2)}</td></tr>)}</tbody>
        </table>
        <div style={{display:"flex", justifyContent:"flex-end", marginTop:12}}><strong>Total: ${Number(po.total).toFixed(2)}</strong></div>
      </div>
    </Shell>
  );
}
function Shell({children}:{children: React.ReactNode}){ return <main className="w-shell"><style>{baseCss}</style>{children}</main>; }
createRoot(document.getElementById("root")!).render(<PurchaseOrderCard />);
