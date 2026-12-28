#!/usr/bin/env bash
# Two disposable databases per project. No cloud credentials or .dev.vars required.
set -euo pipefail
container=$(docker run -d --rm -p 127.0.0.1::5432 -e POSTGRES_USER=neondb_owner -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg16@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30)
trap 'docker rm -f "$container" >/dev/null' EXIT
addr=$(docker port "$container" 5432/tcp)
[[ $addr =~ ^127\.0\.0\.1:[0-9]+$ ]]
for i in {1..60}; do
  docker exec "$container" pg_isready -h 127.0.0.1 -U neondb_owner >/dev/null && break
  sleep 1
done
export TEST_DATABASE_URL="postgresql://neondb_owner@$addr/postgres"
export TEST_DATABASE_URL_CONNECTOR="postgresql://learn_mcp_connector@$addr/postgres"
export DATABASE_URL_ADMIN="$TEST_DATABASE_URL" DATABASE_URL="$TEST_DATABASE_URL_CONNECTOR"
node scripts/migrate.ts --env TEST_DATABASE_URL
files=(tests-db/*.test.ts)
if [[ -d test/tenancy ]]; then
  docker exec "$container" createdb -U neondb_owner dedicated
  export TEST_DATABASE_URL_DEDICATED="postgresql://neondb_owner@$addr/dedicated"
  export TEST_DATABASE_URL_CONNECTOR_DEDICATED="postgresql://learn_mcp_connector@$addr/dedicated"
  export DATABASE_URL_ADMIN_DEDICATED="$TEST_DATABASE_URL_DEDICATED" DATABASE_URL_DEDICATED="$TEST_DATABASE_URL_CONNECTOR_DEDICATED"
  node scripts/migrate.ts --env TEST_DATABASE_URL_DEDICATED
  files+=(test/tenancy/*.test.ts)
fi
node --test --test-concurrency=1 "${files[@]}"

if [[ -f evals/retrieval.json ]]; then
  export EMBEDDING_MODE=test
  unset DATABASE_URL_ADMIN DATABASE_URL_ADMIN_DEDICATED PROD_DATABASE_URL_ADMIN PROD_DATABASE_URL_ADMIN_DEDICATED WORKERS_AI_API_TOKEN
  node scripts/embed.ts
  node scripts/eval-retrieval.ts
fi
