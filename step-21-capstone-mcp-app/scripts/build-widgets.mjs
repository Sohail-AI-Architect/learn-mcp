import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/**
 * Builds each React widget into one self-contained HTML file.
 *
 * Why self-contained: the host renders the `ui://` resource inside a sandboxed
 * frame that may reach only the origins the resource declares. A CDN script
 * would be blocked (and would need a CSP entry), so React, the MCP Apps client
 * and the widget code are bundled into the single HTML file the server serves.
 *
 * Output goes to `widgets/dist/`, which is git-ignored. `predev`, `pretest`,
 * `pretypecheck`, `prebuild` and `predeploy` run this script, so a fresh clone
 * always has the bundles before Vite imports them with `?raw`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outDir = join(root, "widgets", "dist");

const widgets = [
  { name: "orders-table", title: "Orders", root: "orders-table.tsx" },
  { name: "sales-chart", title: "Sales summary", root: "sales-chart.tsx" },
  { name: "order-form", title: "New order", root: "order-form.tsx" },
  { name: "task-status", title: "Task status", root: "task-status.tsx" },
  // Step 21: the composable dashboard built from the block library.
  { name: "dashboard", title: "Sales dashboard", root: "dashboard.tsx" },
  { name: "stock-table", title: "Stock table", root: "stock-table.tsx" },
  { name: "reorder-form", title: "Reorder form", root: "reorder-form.tsx" },
  { name: "purchase-order", title: "Purchase order", root: "purchase-order.tsx" },
  { name: "inventory-dashboard", title: "Inventory dashboard", root: "inventory-dashboard.tsx" },
];

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

for (const widget of widgets) {
  const result = await build({
    entryPoints: [join(root, "widgets", widget.root)],
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    minify: true,
    legalComments: "none",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "warning",
  });

  const script = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<title>${widget.title}</title>
<style>html,body{margin:0;padding:0;background:transparent}#root{display:block}</style>
</head>
<body>
<div id="root"></div>
<script>${script}</script>
</body>
</html>
`;

  const file = join(outDir, `${widget.name}.html`);
  await writeFile(file, html, "utf8");
  console.log(`built widgets/dist/${widget.name}.html (${Math.round(html.length / 1024)} KB)`);
}
