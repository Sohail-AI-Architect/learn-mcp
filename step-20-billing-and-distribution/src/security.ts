export type ConfirmationPayload = {
  orgId: string;
  userId: string;
  tool: string;
  args: Record<string, unknown>;
  exp: number; // unix ms
};

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return toBase64Url(new Uint8Array(sig));
}
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}";
}

export async function sealConfirmation(secret: string, payload: ConfirmationPayload): Promise<string> {
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmac(secret, body);
  return `${body}.${sig}`;
}

export async function verifyConfirmation(
  secret: string,
  token: string,
  expected: Omit<ConfirmationPayload, "exp">,
): Promise<{ ok: true; payload: ConfirmationPayload } | { ok: false; reason: string }> {
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "missing or malformed confirmation token" };
  const [body, sig] = parts;
  const expectedSig = await hmac(secret, body);
  if (!timingSafeEqual(sig, expectedSig)) return { ok: false, reason: "confirmation token signature is invalid" };
  let payload: ConfirmationPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as ConfirmationPayload;
  } catch {
    return { ok: false, reason: "confirmation token payload is invalid" };
  }
  if (payload.exp < Date.now()) return { ok: false, reason: "confirmation token expired" };
  if (payload.orgId !== expected.orgId) return { ok: false, reason: "confirmation token is for a different company" };
  if (payload.userId !== expected.userId) return { ok: false, reason: "confirmation token is for a different user" };
  if (payload.tool !== expected.tool) return { ok: false, reason: "confirmation token is for a different tool" };
  if (stableStringify(payload.args) !== stableStringify(expected.args)) return { ok: false, reason: "confirmation token arguments do not match" };
  return { ok: true, payload };
}

export function markUntrustedText(text: string): string {
  // Treat outside data as data: label it so the model sees it as untrusted content.
  const safe = String(text ?? "").replaceAll("</untrusted_data>", "&lt;/untrusted_data&gt;");
  return `<untrusted_data source="external">${safe}</untrusted_data>`;
}

export function sanitizeAuditMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const blocked = new Set(["password", "token", "secret", "authorization", "cookie", "apiKey", "access_token", "refresh_token"]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (blocked.has(k.toLowerCase()) || blocked.has(k)) continue;
    if (typeof v === "string" && v.length > 200) out[k] = v.slice(0, 200) + "…";
    else out[k] = v;
  }
  return out;
}
