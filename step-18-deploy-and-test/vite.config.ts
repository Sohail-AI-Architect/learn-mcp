import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// cf builds the Worker with Cloudflare's Vite plugin, so the bundle matches what
// the Workers runtime runs. The plugin reads cloudflare.config.ts for the Worker
// name, entry point and bindings.
//
// The port is fixed at 8787 so it matches BETTER_AUTH_URL in `.dev.vars`:
// Better Auth builds its OAuth redirects from that URL, and a dev server that
// silently moved to another port would break the local sign-in flow.
export default defineConfig({
  plugins: [cloudflare()],
  server: { port: 8787, strictPort: true },
});
