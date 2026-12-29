import { createHash } from "node:crypto";

export const worker = "learn-mcp-step-21-staging";

export function stagingOrigin(label: string | undefined) {
  if (!label || label === "raziasohail1987" ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) {
    throw new Error("Expected the new staging workers.dev label only");
  }
  return "https://" + worker + "." + label + ".workers.dev";
}

export function stagingAccount(id: string | undefined) {
  // Fingerprint of the original account. Never use it for Step 21 staging.
  if (!id || !/^[a-f0-9]{32}$/.test(id) ||
      createHash("sha256").update(id).digest("hex") ===
        "61b450d66d93463a4cf4bca42e98c0e49907d94814b6370331c7cda4082b6223") {
    throw new Error("A separate Cloudflare staging account is required");
  }
  return id;
}
