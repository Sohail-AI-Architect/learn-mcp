/**
 * CIMD metadata fetcher for Better Auth's CIMD plugin.
 *
 * Security rules (step 04 guardrails / RFC 9728 guidance):
 * - Refuse HTTP redirects (301/302/303/307/308) so a client_id URL cannot
 *   bounce the server to an unexpected host.
 * - Allow 304 Not Modified so `If-None-Match` revalidation works: when we have a
 *   cached document we send the validator, and a 304 means "use the cached copy".
 *
 * This fetcher also does the minimum SSRF hardening the CIMD docs require of a
 * custom transport: only https (http allowed for loopback), no credentials in
 * the URL, and no fetch to private/loopback hosts except the loopback case used
 * in local development.
 */

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type CacheEntry = {
  etag: string;
  body: string;
  headers: Headers;
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h.endsWith(".localhost");
}

function isPrivateHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (isLoopbackHostname(h)) return false; // loopback handled separately
  // Literal IPv4 private/link-local ranges.
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 0) return true;
  }
  // IPv6 literals: block non-loopback private-ish ranges (fc00::/7, fe80::/10).
  if (h.startsWith("[") || h.includes(":")) {
    const bare = h.replace(/^\[|\]$/g, "").toLowerCase();
    if (bare === "::1") return false;
    if (bare.startsWith("fc") || bare.startsWith("fd")) return true; // unique local
    if (bare.startsWith("fe8") || bare.startsWith("fe9") || bare.startsWith("fea") || bare.startsWith("feb")) return true; // link-local
    if (bare.startsWith("::ffff:")) return true; // mapped IPv4 - be conservative
  }
  return false;
}

export function assertSafeMetadataUrl(url: URL): void {
  if (url.username || url.password) {
    throw new Error("CIMD metadata URL must not contain credentials.");
  }
  const isHttps = url.protocol === "https:";
  const isHttpLoopback = url.protocol === "http:" && isLoopbackHostname(url.hostname);
  if (!isHttps && !isHttpLoopback) {
    throw new Error("CIMD metadata URL must use https (or http for loopback only).");
  }
  if (isPrivateHostname(url.hostname)) {
    throw new Error("CIMD metadata URL must not point to a private address.");
  }
}

/**
 * Create a CIMD fetcher. `cache` is injectable so tests can seed/inspect it;
 * in production we use a module-scoped cache per Worker isolate (best-effort,
 * never trusted for security decisions).
 */
export function createCimdFetch(options?: {
  cache?: Map<string, CacheEntry>;
  fetch?: FetchLike;
}): FetchLike {
  const cache = options?.cache ?? new Map<string, CacheEntry>();
  const doFetch = options?.fetch ?? fetch;

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    assertSafeMetadataUrl(url);

    const key = url.toString();
    const cached = cache.get(key);
    const headers = new Headers(init?.headers);
    // Revalidation: if we have a cached ETag, ask the origin if it changed.
    if (cached?.etag) {
      headers.set("If-None-Match", cached.etag);
    }

    const deadline = AbortSignal.timeout(5000);
    const response = await doFetch(url.toString(), {
      ...init,
      headers,
      signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
      redirect: "manual", // never follow redirects automatically
    });

    if (REDIRECT_STATUSES.has(response.status)) {
      throw new Error(`CIMD metadata fetch refused redirect (${response.status}) to an untrusted location.`);
    }

    if (response.status === 304) {
      if (!cached) {
        throw new Error("CIMD metadata server returned 304 but no cached document exists.");
      }
      // Reuse the cached body. Return a fresh 200 response because Better Auth
      // expects a readable metadata document, not a bare 304.
      return new Response(cached.body, {
        status: 200,
        headers: new Headers({
          "content-type": cached.headers.get("content-type") ?? "application/json",
          etag: cached.etag,
        }),
      });
    }

    if (!response.ok) {
      return response;
    }

    // Cache the body when the server provides an ETag for future revalidation.
    const etag = response.headers.get("etag");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing metadata body.");
    const decoder = new TextDecoder();
    let size = 0;
    let body = "";
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 65536) {
        await reader.cancel();
        throw new Error("Metadata exceeds 64 KiB.");
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
    if (etag) {
      if (cache.size >= 64 && !cache.has(key)) cache.delete(cache.keys().next().value!);
      cache.set(key, { etag, body, headers: new Headers(response.headers) });
    }
    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  };
}
