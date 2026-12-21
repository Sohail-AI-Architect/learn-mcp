import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, removeUndecryptableSigningKeys } from "./auth";
import { resolveIdentity, runWithContext, jsonError } from "./context";
import { runWithDb } from "./server";
import { createServer } from "./server";

type Env = {
  NOTES: KVNamespace;
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
};

const mcpHandler = createMcpHandler(() => createServer(notesChanged));
function notesChanged(): void {
  mcpHandler.notify.resourcesChanged();
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Self-contained pages: no external resources needed. Inline script is
      // allowed via the nonce-free 'unsafe-inline' here only because the page
      // is static server-rendered (no user content injected into script).
      // connect-src 'self' is required so the page's fetch() calls to
      // /api/auth/* work under the CSP (otherwise browsers block them).
      "content-security-policy":
        "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'",
      "x-content-type-options": "nosniff",
    },
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForScript(value: unknown): string {
  // Prevent </script> breakout and HTML-significant chars inside script blocks.
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

function renderSignInPage(oauthQuery: string): string {
  // The oauth query is the original signed query string (without leading '?').
  // It is embedded as a JS string literal (JSON-encoded) so it stays untouched.
  const queryJson = safeJsonForScript(oauthQuery);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Sign in</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #f6f7f9; color: #1a1a1a; margin: 0; padding: 24px; }
    .card { max-width: 440px; margin: 40px auto; background: #fff; border: 1px solid #d9dde3; border-radius: 10px; padding: 24px; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p.lead { margin: 0 0 20px; color: #555; font-size: 14px; }
    label { display: block; margin: 12px 0 4px; font-size: 14px; font-weight: 600; }
    input { width: 100%; box-sizing: border-box; padding: 10px; border: 1px solid #bfc6d1; border-radius: 6px; font-size: 14px; }
    .row { display: flex; gap: 10px; margin-top: 18px; }
    button { flex: 1; padding: 10px 14px; border: 0; border-radius: 6px; font-size: 14px; font-weight: 600; cursor: pointer; }
    button.primary { background: #1f6feb; color: #fff; }
    button.secondary { background: #e9ecef; color: #1a1a1a; }
    button:disabled { opacity: 0.6; cursor: default; }
    #msg { margin-top: 14px; font-size: 14px; min-height: 1.2em; white-space: pre-wrap; }
    #msg.error { color: #b42318; }
    #msg.ok { color: #0a7a2f; }
    .hint { margin-top: 16px; font-size: 12px; color: #666; }
    .name-wrap { display: none; }
    .name-wrap.show { display: block; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Sign in to continue</h1>
    <p class="lead">Sign in or create an account to authorize this MCP client.</p>
    <form id="auth-form" novalidate>
      <div id="name-wrap" class="name-wrap">
        <label for="name">Name (for sign up)</label>
        <input id="name" name="name" type="text" autocomplete="name" placeholder="Your name" />
      </div>
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />
      <div class="row">
        <button type="button" id="btn-signin" class="primary">Sign in</button>
        <button type="button" id="btn-signup" class="secondary">Sign up</button>
      </div>
    </form>
    <div id="msg" role="status" aria-live="polite"></div>
    <p class="hint">New here? Enter your name, email, and password, then choose <strong>Sign up</strong>. Returning? Choose <strong>Sign in</strong>.</p>
    <noscript><p class="hint error">JavaScript is required to complete sign-in.</p></noscript>
  </div>
  <script>
    (function () {
      var OAUTH_QUERY = ${queryJson};
      var msg = document.getElementById('msg');
      var btnIn = document.getElementById('btn-signin');
      var btnUp = document.getElementById('btn-signup');
      var nameWrap = document.getElementById('name-wrap');

      function setMsg(text, kind) {
        msg.textContent = text;
        msg.className = kind || '';
      }
      function setBusy(busy) {
        btnIn.disabled = busy;
        btnUp.disabled = busy;
      }
      function val(id) {
        var el = document.getElementById(id);
        return el ? String(el.value || '').trim() : '';
      }
      async function readJson(res) {
        var text = await res.text();
        try { return text ? JSON.parse(text) : {}; } catch (e) { return { message: text || ('HTTP ' + res.status) }; }
      }
      function errMsg(body, fallback) {
        if (!body) return fallback;
        if (typeof body.message === 'string' && body.message) return body.message;
        if (body.error && typeof body.error.message === 'string') return body.error.message;
        if (typeof body.error === 'string') return body.error;
        return fallback;
      }

      btnUp.addEventListener('click', async function () {
        nameWrap.className = 'name-wrap show';
        var email = val('email');
        var password = val('password');
        var name = val('name');
        if (!email || !password) { setMsg('Email and password are required.', 'error'); return; }
        if (!name) { setMsg('Please enter your name to create an account, then click Sign up again.', 'error'); return; }
        setBusy(true); setMsg('Creating your account...', '');
        try {
          var res = await fetch('/api/auth/sign-up/email', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ name: name, email: email, password: password })
          });
          var body = await readJson(res);
          if (!res.ok) { setMsg('Sign up failed: ' + errMsg(body, 'HTTP ' + res.status), 'error'); return; }
          setMsg('Account created. Continuing authorization...', 'ok');
          var cont = await fetch('/api/auth/oauth2/continue', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ created: true, oauth_query: OAUTH_QUERY })
          });
          if (cont.redirected) { window.location.href = cont.url; return; }
          var loc = cont.headers.get('location');
          if (loc) { window.location.href = loc; return; }
          var contBody = await readJson(cont);
          if (cont.ok && contBody && typeof contBody.redirect === 'string') { window.location.href = contBody.redirect; return; }
          if (cont.ok && contBody && contBody.url && typeof contBody.url === 'string') { window.location.href = contBody.url; return; }
          if (!cont.ok) { setMsg('Account created, but continuing authorization failed: ' + errMsg(contBody, 'HTTP ' + cont.status), 'error'); return; }
          window.location.href = '/api/auth/oauth2/authorize?' + OAUTH_QUERY;
        } catch (e) {
          setMsg('Sign up failed: ' + (e && e.message ? e.message : String(e)), 'error');
        } finally { setBusy(false); }
      });

      btnIn.addEventListener('click', async function () {
        var email = val('email');
        var password = val('password');
        if (!email || !password) { setMsg('Email and password are required.', 'error'); return; }
        setBusy(true); setMsg('Signing in...', '');
        try {
          var res = await fetch('/api/auth/sign-in/email', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email: email, password: password })
          });
          var body = await readJson(res);
          if (!res.ok) { setMsg('Sign in failed: ' + errMsg(body, 'HTTP ' + res.status), 'error'); return; }
          setMsg('Signed in. Continuing authorization...', 'ok');
          // Continue the /api/auth/oauth2/authorize flow with the untouched signed query string.
          window.location.href = '/api/auth/oauth2/authorize?' + OAUTH_QUERY;
        } catch (e) {
          setMsg('Sign in failed: ' + (e && e.message ? e.message : String(e)), 'error');
        } finally { setBusy(false); }
      });
    })();
  </script>
</body>
</html>`;
}

function renderConsentPage(oauthQuery: string, url: URL): string {
  const queryJson = safeJsonForScript(oauthQuery);
  const clientId = url.searchParams.get("client_id") || "Unknown client";
  const scope = url.searchParams.get("scope") || "";
  const scopes = scope.split(/\s+/).filter(Boolean);
  const scopeItems = scopes.length
    ? scopes.map((s) => `<li>${escapeHtml(s)}</li>`).join("")
    : "<li>(no scopes requested)</li>";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize access</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #f6f7f9; color: #1a1a1a; margin: 0; padding: 24px; }
    .card { max-width: 520px; margin: 40px auto; background: #fff; border: 1px solid #d9dde3; border-radius: 10px; padding: 24px; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0 0 12px; color: #444; font-size: 14px; line-height: 1.5; }
    .client { padding: 10px 12px; background: #f3f5f7; border-radius: 6px; font-size: 14px; margin: 12px 0; word-break: break-word; }
    ul { margin: 8px 0 16px 20px; padding: 0; color: #333; font-size: 14px; }
    .row { display: flex; gap: 10px; margin-top: 18px; }
    button { flex: 1; padding: 10px 14px; border: 0; border-radius: 6px; font-size: 14px; font-weight: 600; cursor: pointer; }
    button.primary { background: #1f6feb; color: #fff; }
    button.secondary { background: #e9ecef; color: #1a1a1a; }
    button:disabled { opacity: 0.6; cursor: default; }
    #msg { margin-top: 14px; font-size: 14px; min-height: 1.2em; white-space: pre-wrap; }
    #msg.error { color: #b42318; }
    #msg.ok { color: #0a7a2f; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Authorize this client?</h1>
    <p>The following MCP client is requesting access to your account:</p>
    <div class="client"><strong>Client:</strong> ${escapeHtml(clientId)}</div>
    <p><strong>Requested scopes:</strong></p>
    <ul>${scopeItems}</ul>
    <p>Only continue if you trust this client.</p>
    <div class="row">
      <button type="button" id="btn-allow" class="primary">Allow</button>
      <button type="button" id="btn-deny" class="secondary">Deny</button>
    </div>
    <div id="msg" role="status" aria-live="polite"></div>
  </div>
  <script>
    (function () {
      var OAUTH_QUERY = ${queryJson};
      var msg = document.getElementById('msg');
      var btnAllow = document.getElementById('btn-allow');
      var btnDeny = document.getElementById('btn-deny');
      function setMsg(text, kind) { msg.textContent = text; msg.className = kind || ''; }
      function setBusy(busy) { btnAllow.disabled = busy; btnDeny.disabled = busy; }
      async function readJson(res) {
        var text = await res.text();
        try { return text ? JSON.parse(text) : {}; } catch (e) { return { message: text || ('HTTP ' + res.status) }; }
      }
      function errMsg(body, fallback) {
        if (!body) return fallback;
        if (typeof body.message === 'string' && body.message) return body.message;
        if (body.error && typeof body.error.message === 'string') return body.error.message;
        if (typeof body.error === 'string') return body.error;
        return fallback;
      }
      async function submitConsent(accept) {
        setBusy(true);
        setMsg(accept ? 'Granting access...' : 'Denying access...', '');
        try {
          var res = await fetch('/api/auth/oauth2/consent', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ accept: accept, oauth_query: OAUTH_QUERY })
          });
          if (res.redirected) { window.location.href = res.url; return; }
          var loc = res.headers.get('location');
          if (loc) { window.location.href = loc; return; }
          var body = await readJson(res);
          if (res.ok && body) {
            if (typeof body.redirect === 'string') { window.location.href = body.redirect; return; }
            if (typeof body.url === 'string') { window.location.href = body.url; return; }
            if (typeof body.redirectTo === 'string') { window.location.href = body.redirectTo; return; }
          }
          if (!res.ok) { setMsg('Consent failed: ' + errMsg(body, 'HTTP ' + res.status), 'error'); return; }
          setMsg('Consent recorded, but no redirect was returned.', 'error');
        } catch (e) {
          setMsg('Consent failed: ' + (e && e.message ? e.message : String(e)), 'error');
        } finally { setBusy(false); }
      }
      btnAllow.addEventListener('click', function () { submitConsent(true); });
      btnDeny.addEventListener('click', function () { submitConsent(false); });
    })();
  </script>
</body>
</html>`;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const auth = createAuth(env);

    // Self-contained sign-in / consent pages for the OAuth flow.
    // They must be served before delegating to auth.handler so the MCP plugin's
    // configured loginPage/consentPage routes resolve to real UI.
    // Use the raw query string (not searchParams.toString()) to preserve the
    // exact encoding of the signed oauth_query; re-encoding can break the signature.
    if (request.method === "GET" && url.pathname === "/sign-in") {
      const oauthQuery = url.search.slice(1);
      return htmlResponse(renderSignInPage(oauthQuery));
    }
    if (request.method === "GET" && url.pathname === "/consent") {
      const oauthQuery = url.search.slice(1);
      return htmlResponse(renderConsentPage(oauthQuery, url));
    }

    // Protected MCP resource. requireMcpAuth verifies the bearer token (signature,
    // issuer, audience, expiry) and returns a 401 + WWW-Authenticate discovery
    // challenge when it is missing or invalid.
    if (url.pathname === "/mcp") {
      const resource = `${new URL(env.BETTER_AUTH_URL.trim()).origin}/mcp`;
      const protectedHandler = requireMcpAuth(auth, async (authedRequest, accessTokenClaims) => {
        let identity;
        try {
          identity = await resolveIdentity(env.DB, accessTokenClaims as { sub?: string; org_id?: unknown; email?: unknown });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const status = typeof err === "object" && err !== null && (err as { status?: number }).status === 403 ? 403 : 401;
          return jsonError(message, status);
        }
        // Run the MCP handler inside per-request context (identity + KV + DB).
        // No request data is stored in module scope.
        return runWithDb(env.DB, () =>
          runWithContext({ identity, kv: env.NOTES }, () => mcpHandler(authedRequest, env as unknown as Record<string, unknown>, ctx)),
        );
      }, { resource });

      return protectedHandler(request);
    }

    // All other routes: Better Auth (OAuth endpoints, discovery metadata, sign-in/consent).
    //
    // A rotated BETTER_AUTH_SECRET leaves the stored JWT signing key
    // undecryptable. Check (and repair) that just before the token exchange,
    // because this is the one point where signing happens during an OAuth
    // flow; left alone it fails with an empty HTTP 500 after consent.
    if (request.method === "POST" && url.pathname === "/api/auth/oauth2/token") {
      try {
        const removed = await removeUndecryptableSigningKeys(auth);
        if (removed > 0) {
          console.warn(
            `[auth] removed ${removed} JWT signing key(s) that could not be decrypted with the current secret; a fresh key will be minted for this token exchange.`,
          );
        }
      } catch (err) {
        // Never block the token exchange on this best-effort repair.
        console.error("[auth] signing-key check failed", err);
      }
    }

    try {
      return await auth.handler(request);
    } catch (err) {
      // Better Auth answers its own API errors. Anything reaching here is an
      // unexpected failure (for example a database or crypto error), which
      // better-call would otherwise turn into an empty 500. Log the details and
      // return a readable, secret-free diagnostic instead.
      console.error("[auth] unhandled error", err);
      const message = err instanceof Error ? err.message : "Unexpected authentication error";
      return jsonError(message, 500);
    }
  },
};
