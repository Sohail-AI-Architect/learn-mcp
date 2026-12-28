#!/usr/bin/env bash
# Two disposable databases per project. No cloud credentials or .dev.vars required.
set -euo pipefail
container=$(docker run -d --rm -p 127.0.0.1::5432 -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:pg16)
trap 'docker rm -f "$container" >/dev/null' EXIT
addr=$(docker port "$container" 5432/tcp)
[[ $addr =~ ^127\.0\.0\.1:[0-9]+$ ]]
for i in {1..60}; do
  docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break
  sleep 1
done
export TEST_DATABASE_URL="postgresql://postgres@$addr/postgres"
export TEST_DATABASE_URL_CONNECTOR="postgresql://learn_mcp_connector@$addr/postgres"
export DATABASE_URL_ADMIN="$TEST_DATABASE_URL" DATABASE_URL="$TEST_DATABASE_URL_CONNECTOR"
node scripts/migrate.ts --env TEST_DATABASE_URL
files=(tests-db/*.test.ts)
if [[ -d test/tenancy ]]; then
  docker exec "$container" createdb -U postgres dedicated
  export TEST_DATABASE_URL_DEDICATED="postgresql://postgres@$addr/dedicated"
  export TEST_DATABASE_URL_CONNECTOR_DEDICATED="postgresql://learn_mcp_connector@$addr/dedicated"
  export DATABASE_URL_ADMIN_DEDICATED="$TEST_DATABASE_URL_DEDICATED" DATABASE_URL_DEDICATED="$TEST_DATABASE_URL_CONNECTOR_DEDICATED"
  node scripts/migrate.ts --env TEST_DATABASE_URL_DEDICATED
  files+=(test/tenancy/*.test.ts)
fi
node --test --test-concurrency=1 "${files[@]}"
