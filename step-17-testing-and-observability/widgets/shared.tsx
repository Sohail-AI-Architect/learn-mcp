import { useEffect, useState } from "react";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";

/**
 * The tool result arrives as MCP content blocks. Non-App clients never run
 * this code, so the server also sends a short text summary with every result;
 * the widget only has to turn an error into readable text here.
 */
export function textFromContent(content: unknown): string {
  if (!Array.isArray(content)) return "The tool returned an error.";
  const text = content
    .filter((block): block is { type: string; text?: unknown } => Boolean(block) && typeof block === "object")
    .filter((block) => block.type === "text")
    .map((block) => String(block.text ?? ""))
    .join("\n")
    .trim();
  return text || "The tool returned an error.";
}

type Widget<T> = {
  app: ReturnType<typeof useApp>["app"];
  isConnected: boolean;
  /** Connection or tool error, ready to show to the user. */
  error: string | null;
  data: T | null;
  setData: (data: T | null) => void;
  setError: (message: string | null) => void;
};

/**
 * Connects to the host, listens for this tool's result, and applies the host's
 * theme variables. Everything uses the standard MCP Apps APIs, so the same
 * bundle works in Claude and ChatGPT.
 *
 * The host may send the tool result immediately after the handshake, so the
 * handler is attached in `onAppCreated`, before `connect()` runs.
 */
export function useWidgetData<T>(appName: string): Widget<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { app, isConnected, error: connectionError } = useApp({
    appInfo: { name: appName, version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolresult = (params) => {
        setError(null);
        if (params.isError) {
          setData(null);
          setError(textFromContent(params.content));
          return;
        }
        if (params.structuredContent === undefined) {
          setData(null);
          setError("The tool returned no structured data.");
          return;
        }
        setData(params.structuredContent as T);
      };
    },
  });

  // Sets data-theme and the host's CSS variables on the document, with
  // fallbacks in our own stylesheet for hosts that send only some of them.
  useHostStyles(app, app?.getHostContext());

  return {
    app,
    isConnected,
    error: error ?? (connectionError ? connectionError.message : null),
    data,
    setData,
    setError,
  };
}

/** Keeps the "Load more" cursor in sync when a fresh tool result arrives. */
export function useResetOnData<T>(data: T | null, reset: () => void): void {
  useEffect(() => {
    if (data !== null) reset();
    // `reset` is intentionally not a dependency: it is a local setter helper.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
}

export function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

export function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : date.toISOString().slice(0, 10);
}

/**
 * Shared stylesheet. Every colour is a host variable with a light and a dark
 * fallback, so the widget matches the chat and stays readable when a host sends
 * only a subset of its variables.
 */
export const baseCss = `
  :root {
    --w-bg: var(--color-background-primary, #ffffff);
    --w-bg-soft: var(--color-background-secondary, #f6f7f9);
    --w-text: var(--color-text-primary, #16181d);
    --w-text-soft: var(--color-text-secondary, #5b6270);
    --w-border: var(--color-border-secondary, #d9dde3);
    --w-accent: var(--color-text-info, #1f6feb);
    --w-danger: var(--color-text-danger, #b42318);
    --w-success: var(--color-text-success, #0a7a2f);
    --w-radius: var(--border-radius-md, 8px);
    --w-font: var(--font-sans, system-ui, -apple-system, "Segoe UI", sans-serif);
  }
  :root[data-theme="dark"] {
    --w-bg: var(--color-background-primary, #17181a);
    --w-bg-soft: var(--color-background-secondary, #202226);
    --w-text: var(--color-text-primary, #f2f3f5);
    --w-text-soft: var(--color-text-secondary, #b6bcc8);
    --w-border: var(--color-border-secondary, #3a3d44);
    --w-accent: var(--color-text-info, #7aa7ff);
    --w-danger: var(--color-text-danger, #ff8a80);
    --w-success: var(--color-text-success, #6ed69a);
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --w-bg: var(--color-background-primary, #17181a);
      --w-bg-soft: var(--color-background-secondary, #202226);
      --w-text: var(--color-text-primary, #f2f3f5);
      --w-text-soft: var(--color-text-secondary, #b6bcc8);
      --w-border: var(--color-border-secondary, #3a3d44);
      --w-accent: var(--color-text-info, #7aa7ff);
      --w-danger: var(--color-text-danger, #ff8a80);
      --w-success: var(--color-text-success, #6ed69a);
    }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: transparent; }
  body { font-family: var(--w-font); color: var(--w-text); }
  .w-root {
    background: var(--w-bg);
    color: var(--w-text);
    border: 1px solid var(--w-border);
    border-radius: var(--w-radius);
    padding: 14px 16px 16px;
    font-size: var(--font-text-md-size, 14px);
    line-height: var(--font-text-md-line-height, 1.45);
  }
  .w-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
  .w-title { font-size: var(--font-heading-sm-size, 16px); font-weight: var(--font-weight-semibold, 600); margin: 0; }
  .w-sub { color: var(--w-text-soft); font-size: var(--font-text-sm-size, 13px); }
  .w-state { padding: 18px 8px; text-align: center; color: var(--w-text-soft); }
  .w-state.error { color: var(--w-danger); }
  .w-state strong { display: block; color: var(--w-text); margin-bottom: 4px; }
  .w-state.error strong { color: var(--w-danger); }
  .w-btn {
    font: inherit;
    padding: 7px 12px;
    border-radius: var(--w-radius);
    border: 1px solid var(--w-border);
    background: var(--w-bg-soft);
    color: var(--w-text);
    cursor: pointer;
  }
  .w-btn:hover { border-color: var(--w-accent); }
  .w-btn:focus-visible { outline: 2px solid var(--w-accent); outline-offset: 2px; }
  .w-btn.primary { background: var(--w-accent); border-color: var(--w-accent); color: var(--color-text-inverse, #ffffff); font-weight: var(--font-weight-medium, 500); }
  .w-btn:disabled { opacity: .6; cursor: default; }
  .w-actions { display: flex; align-items: center; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
  .w-note { color: var(--w-text-soft); font-size: var(--font-text-sm-size, 13px); }
  .w-sr {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
    overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
`;
