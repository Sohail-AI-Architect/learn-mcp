# Step 00 notes

## Tool versions

- node: v22.23.5 (**below the required 24.22.1; upgrade before Step 01**)
- npm: 10.9.9
- git: git version 2.34.1
- npx wrangler: not checked. `npx wrangler --version` failed with `npm error 403` (a package version blocked by the security policy). Retry after fixing network or npm policy.

## Readiness checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Yes | None (passed on first try) |
| 2. The terminal | Yes | None (passed on first try) |
| 3. Reading TypeScript | Yes | None (passed on first try) |
| 4. HTTP, JSON and APIs | Yes | None (passed on first try) |
| 5. SQL basics | Yes | None (passed on first try) |
| 6. Keeping secrets safe | Yes | None (passed on first try) |
| 7. Working with Claude in a Claude project | Yes | None (passed on first try) |

## Reflection

- What I learned: I learned how to verify my local development environment, inspect diffs safely, and control Claude's permissions and skills inside a project.
- What was hard and how I got past it: Setting up the project rules and keeping Claude from making unapproved edits was tricky at first, so I added explicit permission instructions and verified every plan before approving.
- What I will learn next: Next, I will learn how to build and deploy a remote MCP server on Cloudflare Workers in Step 01.
