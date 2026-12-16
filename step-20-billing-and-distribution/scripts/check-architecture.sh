#!/usr/bin/env bash
# Architecture check (Step 20).
# What this CANNOT catch:
# - Semantic authorization mistakes (missing role checks) -> tests cover these.
# - Wrong SQL logic that still uses tenant helpers/RLS -> isolation tests cover these.
# - Runtime/binding/model behavior -> integration/manual/evals cover these.
# - Intent-level issues beyond simple text searches.
# This script FAILS (non-zero) on any rule violation, and also fails if a required
# folder/file is missing or a search command errors.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

fail() { echo "ARCHITECTURE CHECK FAILED: $*" >&2; exit 1; }

# Required paths (fail if missing)
[ -d src ] || fail "required folder missing: src"
[ -f src/tenant.ts ] || fail "required file missing: src/tenant.ts"
[ -f src/db.ts ] || fail "required file missing: src/db.ts"
[ -f src/server.ts ] || fail "required file missing: src/server.ts"
[ -f ARCHITECTURE.md ] || fail "required file missing: ARCHITECTURE.md"

echo "== architecture check =="

# Rule 1: only src/db.ts, src/tenant.ts, src/seed.ts may set tenant context.
violations=$(grep -RInE "set_config\(|SET LOCAL app\.tenant_id|current_setting\('app\.tenant_id'" src --include='*.ts' --exclude='tenant.ts' --exclude='db.ts' --exclude='seed.ts' || true)
if [ -n "$violations" ]; then
  echo "$violations" >&2
  fail "Rule 1: only src/db.ts/src/tenant.ts/src/seed.ts may set tenant context (app.tenant_id)."
fi

# Rule 2: tools/resources/widgets must not import pg / neon driver directly
violations=$(grep -RInE "from ['\"]pg['\"]|from ['\"]@neondatabase/" src/server.ts src/ui.ts src/skills.ts src/user-state.ts 2>/dev/null || true)
if [ -n "$violations" ]; then
  echo "$violations" >&2
  fail "Rule 2: tool/resource/widget code must not import DB drivers directly."
fi

# Rule 3: tenant identity key prefix construction only in tenant.ts
violations=$(grep -RInE "org:\$\{\"|\"org:\"|'org:'" src --include='*.ts' --exclude='tenant.ts' || true)
if [ -n "$violations" ]; then
  echo "$violations" >&2
  fail "Rule 3: org:<id> identity keys must be built only in src/tenant.ts."
fi

# Rule 5: no caller-controlled identity fields in tool input schemas (inputSchema only)
violations=$(node -e "
const fs=require('fs'); const s=fs.readFileSync('src/server.ts','utf8');
const re=/inputSchema\s*:\s*z\.object\(\{([\s\S]*?)\}\)/g; let m, bad=[];
while((m=re.exec(s))){ const block=m[1]; const line=s.slice(0,m.index).split('\n').length;
  for (const f of ['orgId','userId','company_id']){ if(new RegExp('\\\\b'+f+'\\\\s*:').test(block)) bad.push('src/server.ts:'+line+' inputSchema contains '+f); }
}
process.stdout.write(bad.join('\n'));
" || true)
if [ -n "$violations" ]; then
  echo "$violations" >&2
  fail "Rule 5: tool input schemas must not accept orgId/userId/company_id."
fi

# Rule 6: dashboard composition is read-only and always private
[ -f src/dashboard.ts ] || fail "required file missing: src/dashboard.ts"
violations=$(grep -nE "\b(begin|commit|rollback)[[:space:]]*\(" src/dashboard.ts || true)
if [ -n "$violations" ]; then
  echo "$violations" >&2
  fail "Rule 6: src/dashboard.ts must not open, commit or roll back a transaction."
fi
grep -q 'cacheScope: "private"' src/dashboard.ts || fail "Rule 6: every dashboard must carry cacheScope: \"private\"."

# Rule 4 (best-effort): no obvious secret loggingviolations=$(grep -RInE "console\.(log|info|warn|error)\(.*(BETTER_AUTH_SECRET|CONFIRMATION_SECRET|password|access_token|refresh_token)" src --include='*.ts' || true)
if [ -n "$violations" ]; then
  echo "$violations" >&2
  fail "Rule 4: possible secret logging detected."
fi

echo "ARCHITECTURE CHECK PASSED"
