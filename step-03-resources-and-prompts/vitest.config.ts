import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside the Workers runtime (workerd) through Miniflare, so the
// handler behaves the same way it does on Cloudflare. `config: true` reads the
// same cloudflare.config.ts that cf deploys, bindings included.
export default defineConfig({
  plugins: [cloudflareTest({ config: true })],
});
