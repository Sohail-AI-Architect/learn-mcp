import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";

type Status = {
  report_id?: string; year?: number; status?: string; current_step?: string | null;
  summary_text?: string | null; error_text?: string | null; approved_by?: string | null;
};

function App() {
  const [data, setData] = useState<Status | null>(null);
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      const msg = event.data;
      if (msg?.type === "tool-result" && msg?.structuredContent) setData(msg.structuredContent as Status);
      if (msg?.structuredContent?.report_id) setData(msg.structuredContent as Status);
    };
    window.addEventListener("message", handler);
    // @ts-ignore
    const initial = (window as any).openai?.toolOutput ?? (window as any).__MCP_WIDGET_INITIAL__;
    if (initial?.structuredContent) setData(initial.structuredContent as Status);
    return () => window.removeEventListener("message", handler);
  }, []);
  const s = data?.status ?? "unknown";
  const color = s === "completed" ? "#1a7f37" : s === "failed" || s === "refused" || s === "cancelled" ? "#c62828" : s === "input_required" ? "#b26a00" : "#1565c0";
  return (
    <div style={{ fontFamily: "system-ui, sans-serif", padding: 16, lineHeight: 1.4 }}>
      <h2 style={{ margin: "0 0 8px" }}>Report task status</h2>
      {!data ? <p>Waiting for task status…</p> : (
        <div style={{ border: "1px solid #ddd", borderRadius: 8, padding: 12 }}>
          <div><strong>Report:</strong> {data.report_id} (year {data.year})</div>
          <div><strong>Status:</strong> <span style={{ color, fontWeight: 700 }}>{s}</span></div>
          <div><strong>Step:</strong> {data.current_step ?? "-"}</div>
          {data.summary_text && <div style={{ marginTop: 8 }}><strong>Summary:</strong> {data.summary_text}</div>}
          {data.error_text && <div style={{ marginTop: 8, color: "#c62828" }}><strong>Error:</strong> {data.error_text}</div>}
          {data.approved_by && <div style={{ marginTop: 8 }}><strong>Approved by:</strong> {data.approved_by}</div>}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
