import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, removeUndecryptableSigningKeys } from "./auth";
import { runWithContext } from "./context";
import { resolveTenant } from "./tenant";
import { createServer, runWithDb, type ServerEnv } from "./server";
import { UserState } from "./user-state";
import { processImportBatch, markImportRowsFailedFromDlq, type ImportBatchMessage, type ImportDbEnv } from "./imports";
import { deliverOutboxEvent, type EventEnvelope } from "./events.ts";
import { logEvent } from "./observability.ts";
import { SalesReportWorkflow } from "./sales-report-workflow.ts";
import { BillingUsage } from "./billing-usage.ts";
import { applyStripeEvent, verifyStripeSignature } from "./billing.ts";

export { UserState, SalesReportWorkflow, BillingUsage };

type Env = ServerEnv & ImportDbEnv & {
  BILLING_USAGE?: DurableObjectNamespace<BillingUsage>;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_PRO?: string;
  STRIPE_PRICE_TEAM?: string;
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  HYPERDRIVE: Hyperdrive;
  HYPERDRIVE_DEDICATED: Hyperdrive;
  SETTINGS_CACHE: KVNamespace;
  USER_STATE: DurableObjectNamespace<UserState>;
  ORDER_IMPORTS?: Queue<ImportBatchMessage>;
  EVENTS_QUEUE?: Queue<EventEnvelope>;
  SALES_REPORT?: Workflow;
};

const mcpHandler = createMcpHandler(() => createServer());

function jsonError(message: string, status = 400): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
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
      function hasOauthQuery() {
        return typeof OAUTH_QUERY === 'string' && OAUTH_QUERY.indexOf('client_id=') !== -1 && OAUTH_QUERY.indexOf('response_type=') !== -1;
      }
      function continueOauthOrDone(doneMsg) {
        if (hasOauthQuery()) {
          window.location.href = '/api/auth/oauth2/authorize?' + OAUTH_QUERY;
          return;
        }
        setMsg(doneMsg + ' You can close this page and return to your MCP client (Claude/ChatGPT) to connect.', 'ok');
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
          if (!hasOauthQuery()) { continueOauthOrDone('Account created and signed in.'); return; }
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
          continueOauthOrDone('Account created and signed in.');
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
          // Continue the /api/auth/oauth2/authorize flow only when a real OAuth query is present.
          continueOauthOrDone('Signed in successfully.');
        } catch (e) {
          setMsg('Sign in failed: ' + (e && e.message ? e.message : String(e)), 'error');
        } finally { setBusy(false); }
      });
    })();
  </script>
</body>
</html>`;
}

function renderBillingPage(kind: "success" | "cancel" | "upgrade", plan?: string | null): string {
  const safePlan = plan === "pro" || plan === "team" || plan === "free" ? plan : null;
  const title =
    kind === "success" ? "Checkout returned" :
    kind === "cancel" ? "Checkout canceled" :
    "Plan upgrade";
  const lead =
    kind === "success"
      ? "Stripe Checkout redirected you back to Stockroom. This redirect does not confirm payment."
      : kind === "cancel"
        ? "No payment was completed and no plan was changed."
        : "Use the Stockroom MCP tool to request a secure Stripe Checkout link.";
  const detail =
    kind === "success"
      ? "Your plan changes only after Stockroom receives and verifies the Stripe webhook. If payment completed, the new plan will appear after webhook confirmation."
      : kind === "cancel"
        ? "You can return to your MCP client and request a new checkout link if you still want to upgrade."
        : "Checkout opens outside chat on Stripe. Card details never pass through chat, and plan changes apply only after verified Stripe webhook confirmation.";
  const planLine = safePlan ? `<p><strong>Requested plan:</strong> ${escapeHtml(safePlan)}</p>` : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #f6f7f9; color: #1a1a1a; margin: 0; padding: 24px; }
    .card { max-width: 560px; margin: 40px auto; background: #fff; border: 1px solid #d9dde3; border-radius: 10px; padding: 24px; box-shadow: 0 1px 2px rgba(0,0,0,.04); }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0 0 12px; color: #444; font-size: 14px; line-height: 1.5; }
    .note { padding: 10px 12px; background: #f3f5f7; border-radius: 6px; font-size: 13px; color: #333; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(lead)}</p>
    ${planLine}
    <p class="note">${escapeHtml(detail)}</p>
  </div>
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


function renderAcceptInvitationPage(invitationId: string): string {
  const idJson = safeJsonForScript(invitationId);
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>' +
    '<title>Accept invitation</title><style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f6f7f9;color:#1a1a1a;margin:0;padding:24px}.card{max-width:480px;margin:40px auto;background:#fff;border:1px solid #d9dde3;border-radius:10px;padding:24px}h1{margin:0 0 8px;font-size:22px}p{margin:0 0 12px;color:#444;font-size:14px;line-height:1.5}button{width:100%;padding:10px 14px;border:0;border-radius:6px;font-size:14px;font-weight:600;cursor:pointer;background:#1f6feb;color:#fff;margin-top:10px}#msg{margin-top:14px;font-size:14px;min-height:1.2em;white-space:pre-wrap}#msg.error{color:#b42318}#msg.ok{color:#0a7a2f}a{color:#1f6feb}</style></head>' +
    '<body><div class="card"><h1>Accept company invitation</h1><p>Sign in with the same email address the invitation was sent to, then accept.</p>' +
    '<p>If you are not signed in yet, <a href="/sign-in">sign in first</a>, then come back to this link.</p>' +
    '<button id="accept">Accept invitation</button><div id="msg" role="status" aria-live="polite"></div></div>' +
    '<script>(function(){var INVITE_ID=' + idJson + ';var btn=document.getElementById("accept");var msg=document.getElementById("msg");function setMsg(t,k){msg.textContent=t;msg.className=k||"";}btn.addEventListener("click",async function(){btn.disabled=true;setMsg("Accepting...","");try{var res=await fetch("/accept-invitation?id="+encodeURIComponent(INVITE_ID),{method:"POST",credentials:"include"});var text=await res.text();if(res.ok){document.open();document.write(text);document.close();return;}try{var j=JSON.parse(text);setMsg(j.error||text,"error");}catch(e){setMsg(text||("HTTP "+res.status),"error");}}catch(e){setMsg(String(e&&e.message||e),"error");}finally{btn.disabled=false;}});})();</script></body></html>';
}

async function handleAcceptInvitation(request: Request, env: Env, auth: ReturnType<typeof createAuth>, invitationId: string): Promise<Response> {
  if (!invitationId) return jsonError("Missing invitation id.", 400);
  // Require a signed-in browser session.
  const session = await auth.api.getSession({ headers: request.headers });
  const user = session?.user as { id?: string; email?: string; emailVerified?: boolean } | undefined;
  if (!user?.id || !user?.email) return jsonError("Sign in first, then accept the invitation with the invited email.", 401);

  const inv = await env.DB.prepare(
    `SELECT id, organizationId, email, role, status, expiresAt FROM invitation WHERE id = ? LIMIT 1`
  ).bind(invitationId).first<{ id: string; organizationId: string; email: string; role: string | null; status: string; expiresAt: string }>();
  if (!inv) return jsonError("Invitation not found.", 404);
  if (inv.status !== "pending") return jsonError(`Invitation is ${inv.status}.`, 400);
  if (new Date(inv.expiresAt).getTime() < Date.now()) return jsonError("Invitation has expired.", 400);

  const invitedEmail = inv.email.trim().toLowerCase();
  const signedInEmail = String(user.email).trim().toLowerCase();
  if (invitedEmail !== signedInEmail) {
    return jsonError("This invitation was issued to a different email address. Sign in with the invited email.", 403);
  }
  if (!user.emailVerified) {
    return jsonError("Your email must be verified before accepting this invitation.", 403);
  }

  // Ensure not already a member.
  const existing = await env.DB.prepare(`SELECT id FROM member WHERE organizationId = ? AND userId = ? LIMIT 1`).bind(inv.organizationId, user.id).first<{ id: string }>();
  const role = (inv.role === "admin" || inv.role === "owner") ? inv.role : "member";
  const now = new Date().toISOString();
  const batch = [
    env.DB.prepare(`UPDATE invitation SET status = 'accepted' WHERE id = ? AND status = 'pending'`).bind(invitationId),
  ];
  if (!existing) {
    batch.unshift(env.DB.prepare(`INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), inv.organizationId, user.id, role, now));
  }
  await env.DB.batch(batch);
  return htmlResponse(`<!doctype html><html><body style="font-family:system-ui;padding:24px"><h1>Invitation accepted</h1><p>You joined the company. You can now reconnect your MCP client and select this company.</p></body></html>`);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const auth = createAuth(env);

    // Self-contained sign-in / consent pages for the OAuth flow.
    if (request.method === "GET" && url.pathname === "/sign-in") {
      const oauthQuery = url.search.slice(1);
      return htmlResponse(renderSignInPage(oauthQuery));
    }
    if (request.method === "GET" && url.pathname === "/consent") {
      const oauthQuery = url.search.slice(1);
      return htmlResponse(renderConsentPage(oauthQuery, url));
    }

    // Billing return pages (no payment confirmation; webhook is the source of truth).
    if (request.method === "GET" && url.pathname === "/billing/success") {
      return htmlResponse(renderBillingPage("success"));
    }
    if (request.method === "GET" && url.pathname === "/billing/cancel") {
      return htmlResponse(renderBillingPage("cancel"));
    }
    if (request.method === "GET" && url.pathname === "/billing/upgrade") {
      return htmlResponse(renderBillingPage("upgrade", url.searchParams.get("plan")));
    }

    // Stripe webhook (no signed-in user). Signature is verified against the raw body.
    if (request.method === "POST" && url.pathname === "/webhooks/stripe") {
      const secret = (env.STRIPE_WEBHOOK_SECRET ?? "").trim();
      const raw = await request.text();
      const ok = await verifyStripeSignature(raw, request.headers.get("stripe-signature"), secret);
      if (!ok) return jsonError("Invalid Stripe signature.", 400);
      let event;
      try { event = JSON.parse(raw); } catch { return jsonError("Invalid JSON.", 400); }
      const result = await applyStripeEvent(env.HYPERDRIVE.connectionString, event);
      logEvent("billing.webhook", { eventId: event?.id, type: event?.type, applied: result.applied, reason: result.reason, orgId: result.orgId ?? null });
      return new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json; charset=utf-8" } });
    }

    // Invitation acceptance (signed-in browser page). No email is sent; the admin shares the link.
    if (url.pathname === "/accept-invitation") {
      const id = url.searchParams.get("id") ?? "";
      if (request.method === "GET") {
        return htmlResponse(renderAcceptInvitationPage(id));
      }
      if (request.method === "POST") {
        return handleAcceptInvitation(request, env, auth, id);
      }
      return new Response("Method not allowed", { status: 405 });
    }

    // Protected MCP resource. requireMcpAuth verifies the bearer token.
    if (url.pathname === "/mcp") {
      const protectedHandler = requireMcpAuth(auth, async (authedRequest, accessTokenClaims) => {
        let tenant;
        try {
          tenant = await resolveTenant(
            env.DB,
            env.HYPERDRIVE.connectionString,
            accessTokenClaims as { sub?: string; org_id?: unknown; email?: unknown },
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const status = typeof err === "object" && err !== null && (err as { status?: number }).status === 403 ? 403 : 401;
          return jsonError(message, status);
        }
        // Run the MCP handler inside per-request context. No request data in module scope.
        return runWithDb({ d1: env.DB, env }, () =>
          runWithContext({ tenant }, () => mcpHandler(authedRequest, env as unknown as Record<string, unknown>, ctx)),
        );
      }, { resource: `${new URL(env.BETTER_AUTH_URL.trim()).origin}/mcp` });

      return protectedHandler(request);
    }

    // All other routes: Better Auth (OAuth endpoints, discovery metadata, sign-in/consent).
    if (request.method === "POST" && url.pathname === "/api/auth/oauth2/token") {
      try {
        const removed = await removeUndecryptableSigningKeys(auth);
        if (removed > 0) {
          console.warn(
            `[auth] removed ${removed} JWT signing key(s) that could not be decrypted with the current secret; a fresh key will be minted for this token exchange.`,
          );
        }
      } catch (err) {
        console.error("[auth] signing-key check failed", err);
      }
    }

    try {
      return await auth.handler(request);
    } catch (err) {
      console.error("[auth] unhandled error", err);
      const message = err instanceof Error ? err.message : "Unexpected authentication error";
      return jsonError(message, 500);
    }
  },

  async queue(batch: MessageBatch<ImportBatchMessage | EventEnvelope>, env: Env): Promise<void> {
    for (const message of batch.messages) {
      try {
        if (batch.queue === "learn-mcp-step-21-order-imports-dlq") {
          await markImportRowsFailedFromDlq(env, message.body as ImportBatchMessage, "Import batch moved to dead-letter queue after repeated failures.");
          message.ack();
          continue;
        }
        if (batch.queue === "learn-mcp-step-21-events-dlq") {
          console.error("[events-dlq] event delivery failed permanently", (message.body as EventEnvelope)?.eventId);
          message.ack();
          continue;
        }
        if (batch.queue === "learn-mcp-step-21-events") {
          const result = await deliverOutboxEvent(env, message.body as EventEnvelope);
          message.ack();
          logEvent("queue.event", { queue: batch.queue, eventId: (message.body as EventEnvelope).eventId, orgId: (message.body as EventEnvelope).orgId, userId: (message.body as EventEnvelope).userId, requestId: (message.body as EventEnvelope).requestId, delivered: result.delivered, skipped: result.skipped, result: "ok" });
          continue;
        }
        const result = await processImportBatch(env, message.body as ImportBatchMessage);
        message.ack();
        logEvent("queue.import", { queue: batch.queue, importId: (message.body as ImportBatchMessage).importId, orgId: (message.body as ImportBatchMessage).envelope.orgId, userId: (message.body as ImportBatchMessage).envelope.userId, requestId: (message.body as ImportBatchMessage).envelope.requestId, ok: result.ok, failed: result.failed, result: "ok" });
      } catch (err) {
        logEvent("queue.error", { queue: batch.queue, errorType: (err as Error)?.name ?? "Error", result: "error" });
        message.retry();
      }
    }
  },
};