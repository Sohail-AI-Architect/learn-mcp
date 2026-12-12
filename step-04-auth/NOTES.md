https://learn-mcp-step-04.raziasohail1987.workers.dev/mcp

# Step 04 notes

## Live deployed MCP endpoint

- Worker: `learn-mcp-step-04`
- MCP endpoint: `https://learn-mcp-step-04.raziasohail1987.workers.dev/mcp`
- Deployed version: `7d0f28c6-6a39-4e0b-8838-c6cfde3110e9`

## Architecture and multi-tenancy summary

- Better Auth runs inside the Cloudflare Worker as the OAuth/OIDC server for this MCP, using `emailAndPassword`, `organization`, `jwt` (JWKS), `mcp` (`/api/auth/mcp/*`), and `cimd` (Client ID Metadata Documents) on Cloudflare D1 for auth data (`user`, `session`, `account`, `organization`, `member`, `verification`, `jwks`, OAuth client/consent/token tables). Notes stay in Workers KV.
- Identity is derived only from the verified bearer token on every `/mcp` request (`resolveIdentity` reads the token via Better Auth, then resolves the active company from the verified token's active organization and re-checks membership/role in D1). The server never takes `org_id` or `user_id` from tool input.
- On first sign-in, `ensurePersonalOrg` creates a personal company and makes the user its `owner` (with `member` available for role checks). Notes are scoped per user inside a company with composite KV keys (`org:<orgId>:user:<userId>:note:<noteId>`), so listing/reading/deleting only touches that prefix. `list_company_members` is a read-only, admin/owner-only tool and returns a clear 403-style error for members.
- Production fixes applied: PBKDF2 password hashing via Web Crypto (Workers 10ms CPU limit), raw `url.search.slice(1)` passed through for OAuth signature preservation, CSP `connect-src 'self'` for the sign-in form, and self-healing `removeUndecryptableSigningKeys()` before token exchange so a rotated `BETTER_AUTH_SECRET` cannot leave a stale undecryptable JWKS row behind.

## Client evidence

- `claude.png` shows the `learn-mcp-step-04` connector connected in Claude, creating a note ("Step 4 Private Note", "Scoped to my user and company"), listing notes, and calling `list_company_members`.
- `chatgpt.png` shows the step-04 MCP connector connected in ChatGPT, creating/listing the same scoped note and calling `list_company_members` (all operations successful).

## Project defence video

**Project Defence Video:** https://drive.google.com/file/d/1M1W3QKlN8Ss3uZPj2aGwPmXGh8PHzV_S/view?usp=sharing

## Reflection

- What I learned: MCP auth is real OAuth discovery + token verification, and the server must turn a verified token into the only trusted identity (company/user/role) before any tool touches data.
- What was hard and how I got past it: Claude's OAuth token exchange failed in production because a stale JWKS row was encrypted with an old secret and Worker CPU/signature details broke the flow; I traced it with targeted deploy-time checks, then fixed hashing/signature handling and added self-healing signing-key cleanup plus a real CIMD end-to-end test.
- What I will learn next: move business data into Neon with row-level security and keep the same tenant isolation rules while the storage becomes relational.
