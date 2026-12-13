import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// cf builds the Worker with Cloudflare's Vite plugin, so the bundle matches what
// the Workers runtime runs. The plugin reads cloudflare.config.ts for the Worker
// name, entry point and bindings.
export default defineConfig({
  plugins: [cloudflare()],
});
