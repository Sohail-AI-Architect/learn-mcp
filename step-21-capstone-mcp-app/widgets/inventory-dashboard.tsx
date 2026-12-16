import { createRoot } from "react-dom/client";
import { baseCss, useWidgetData } from "./shared";

type Payload = { intent?: string; kpis?: {label:string; value:number}[]; lowStock?: any[]; purchaseOrdersByStatus?: any[]; recentMovements?: any[] };
function Card({label,value}:{label:string;value:number}){ return <div style={{border:"1px solid var(--color-border,#ddd)",borderRadius:12,padding:14,minWidth:140}}><div className="w-sub">{label}</div><div style={{fontSize:28,fontWeight:700}}>{typeof value==='number' && label.toLowerCase().includes('value') ? `$${value.toFixed(2)}` : value}</div></div>; }
function InventoryDashboard(){
  const {error,data}=useWidgetData<Payload>("Inventory Dashboard");
  if(error) return <Shell><div className="w-state error" role="alert"><strong>Dashboard could not be loaded</strong>{error}</div></Shell>;
  if(!data) return <Shell><div className="w-state" role="status"><strong>Loading dashboard…</strong></div></Shell>;
  const kpis=data.kpis||[]; const low=data.lowStock||[]; const pos=data.purchaseOrdersByStatus||[]; const moves=data.recentMovements||[];
  return <Shell>
    <div className="w-header"><div><p className="w-eyebrow">Stockroom Inventory</p><h1 className="w-title">Inventory dashboard</h1><p className="w-sub">Intent: {data.intent||"overview"}. KPI overview, low-stock items, PO status, and recent movements.</p></div><span className="w-badge">Live</span></div>
    <div style={{display:"flex",gap:12,flexWrap:"wrap",padding:"0 18px 18px"}}>{kpis.map(k=><Card key={k.label} label={k.label} value={k.value}/>)}</div>
    <div style={{display:"grid",gap:16,padding:"0 18px 18px"}}>
      <section><h2 style={{margin:"0 0 8px"}}>Low stock</h2>{low.length===0?<p className="w-sub">No low-stock items.</p>:<table className="w-table"><thead><tr><th>SKU</th><th>Product</th><th>On hand</th><th>Reorder point</th><th>Suggested qty</th></tr></thead><tbody>{low.map((p:any)=><tr key={p.product_id}><td>{p.sku}</td><td>{p.name}</td><td>{p.on_hand}</td><td>{p.reorder_point}</td><td>{p.reorder_qty}</td></tr>)}</tbody></table>}</section>
      <section><h2 style={{margin:"0 0 8px"}}>Purchase orders by status</h2>{pos.length===0?<p className="w-sub">No purchase orders.</p>:<table className="w-table"><thead><tr><th>Status</th><th>Count</th></tr></thead><tbody>{pos.map((r:any)=><tr key={r.status}><td>{r.status}</td><td>{r.count}</td></tr>)}</tbody></table>}</section>
      <section><h2 style={{margin:"0 0 8px"}}>Recent stock movements</h2>{moves.length===0?<p className="w-sub">No movements.</p>:<table className="w-table"><thead><tr><th>When</th><th>Product</th><th>Delta</th><th>Reason</th></tr></thead><tbody>{moves.map((m:any)=><tr key={m.movement_id}><td>{new Date(m.created_at).toLocaleString()}</td><td>{m.product_name||m.product_id}</td><td>{m.delta>0?`+${m.delta}`:m.delta}</td><td>{m.reason}</td></tr>)}</tbody></table>}</section>
    </div>
  </Shell>;
}
function Shell({children}:{children: React.ReactNode}){ return <main className="w-shell"><style>{baseCss}</style>{children}</main>; }
createRoot(document.getElementById("root")!).render(<InventoryDashboard />);
