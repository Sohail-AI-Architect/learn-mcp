/**
 * Vite's `?raw` import: the widget bundles are single-file HTML strings that the
 * server serves as `ui://` resources. The files are built by
 * `scripts/build-widgets.mjs` before dev, test, typecheck and deploy.
 */
declare module "*?raw" {
  const content: string;
  export default content;
}
