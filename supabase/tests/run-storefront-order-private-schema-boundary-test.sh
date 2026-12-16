#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
container="baci-storefront-order-schema-${RANDOM}-$$"
postgres_password="test"

cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
}
trap cleanup EXIT

wait_for_postgres() {
  for _ in $(seq 1 30); do
    logs="$(docker logs "$container" 2>&1 || true)"
    if grep -Fq 'PostgreSQL init process complete; ready for start up.' <<<"$logs" &&
      docker exec -e PGPASSWORD="$postgres_password" "$container" \
        psql -X -qAt -U postgres -h 127.0.0.1 \
        -c 'SELECT 1' >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  docker logs "$container" >&2 || true
  return 1
}

docker run --name "$container" -e POSTGRES_PASSWORD="$postgres_password" \
  -d mirror.gcr.io/library/postgres:17-alpine@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24 >/dev/null
wait_for_postgres

docker exec -e PGPASSWORD="$postgres_password" -i "$container" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 \
  < "$repo_root/supabase/tests/storefront_order_private_schema_boundary_fixture.sql"
docker exec -e PGPASSWORD="$postgres_password" -i "$container" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 \
  < "$repo_root/supabase/migrations/20260804120000_restore_storefront_order_private_schema_usage.sql"
docker exec -e PGPASSWORD="$postgres_password" -i "$container" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 \
  < "$repo_root/supabase/migrations/20260804130000_harden_storefront_order_private_schema_boundary.sql"
docker exec -e PGPASSWORD="$postgres_password" -i "$container" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 \
  < "$repo_root/supabase/migrations/20260804140000_harden_authenticated_private_schema_delegates.sql"
docker exec -e PGPASSWORD="$postgres_password" -i "$container" \
  psql -X -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 \
  < "$repo_root/supabase/tests/storefront_order_private_schema_boundary_assertions.sql"

echo 'Storefront order private-schema boundary PostgreSQL test passed'
