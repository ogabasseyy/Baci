#!/usr/bin/env bash
# Disposable Unix-socket cluster only. Never use the caller's PG connection.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d /tmp/brilstash-check.XXXXXXXX)
cleanup() {
  pg_ctl -D "$tmp/db" -m fast stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
unset PGSERVICE PGHOSTADDR PGOPTIONS PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE
initdb -D "$tmp/db" -A trust --locale=C -E UTF8 >/dev/null
pg_ctl -D "$tmp/db" -o "-k $tmp -c listen_addresses=''" -l "$tmp/log" start >/dev/null
sql=(psql -XqAt -v ON_ERROR_STOP=1 -h "$tmp" -U "$(id -un)" -d postgres)
mkdir "$tmp/tests"
ln -s "$root/../migrations" "$tmp/migrations"
cp "$root"/brilstash_catalogue*.sql "$tmp/tests/"
cp -R "$root/brilstash" "$tmp/tests/"
# Commit only this private copy of the fixture after its positive grant test.
sed '/^SAVEPOINT verification_drift;/,$d' "$root/brilstash/internal-verification.inc.sql" >"$tmp/tests/brilstash/internal-verification.inc.sql"
cat >>"$tmp/tests/brilstash/internal-verification.inc.sql" <<'SQL'
COMMIT;
CREATE OR REPLACE FUNCTION private.brilstash_payload_has_wire_shape(p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(4875);
  RETURN true;
END $$;
SQL
# End the outer script at that include without changing the regular rollback suite.
sed '/^\\ir internal-verification.inc.sql/,$d' "$root/brilstash/paged-reader.inc.sql" >"$tmp/tests/brilstash/paged-reader.inc.sql"
printf '%s\n' '\ir internal-verification.inc.sql' '\endif' >>"$tmp/tests/brilstash/paged-reader.inc.sql"
sed '/^\\set brilstash_on_demand false/,$d' "$root/brilstash_catalogue_sources.sql" >"$tmp/tests/setup.sql"
printf '%s\n' '\set brilstash_on_demand true' '\ir brilstash/paged-reader.inc.sql' >>"$tmp/tests/setup.sql"
"${sql[@]}" -f "$tmp/tests/setup.sql" >"$tmp/setup.log"
# Isolate each concurrent change in a copy of the committed synthetic fixture.
target=30000000-0000-4000-8000-000000000003
check_race() {
  local scenario=$1 change=$2
  "${sql[@]}" -c "CREATE DATABASE $scenario TEMPLATE postgres"
  local client=(psql -XqAt -v ON_ERROR_STOP=1 -h "$tmp" -U "$(id -un)" -d "$scenario")
  "${client[@]}" -c "UPDATE private.brilstash_internal_verifications SET issued_at=statement_timestamp()"
  # Hold the reader inside validation until the competing change has committed.
  "${client[@]}" >"$tmp/$scenario.writer" <<SQL &
SET statement_timeout = '30s';
SELECT pg_advisory_lock(4875);
\! touch "$tmp/$scenario.ready"
DO \$\$
BEGIN
  WHILE NOT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=4875 AND NOT granted) LOOP
    PERFORM pg_sleep(0.05);
  END LOOP;
END \$\$;
$change RETURNING 'changed';
SELECT pg_advisory_unlock(4875);
SQL
  local writer=$!
  for i in {1..300}; do
    [[ -f "$tmp/$scenario.ready" ]] && break
    sleep 0.05
  done
  [[ -f "$tmp/$scenario.ready" ]] || { echo 'Writer failed to acquire lock' >&2; exit 1; }
  "${client[@]}" -c "BEGIN READ ONLY; SET LOCAL statement_timeout='35s'; SET LOCAL ROLE anon;
    SELECT fixture.read_brilstash_page('verify_' || repeat('b',64),1,100,250000)->>'status'; COMMIT" >"$tmp/result"
  wait "$writer"
  grep -qx changed "$tmp/$scenario.writer"
  grep -qx unauthorized "$tmp/result" || { echo "Concurrent $scenario ignored" >&2; exit 1; }
  echo "Concurrent $scenario denied"
}
check_race revocation "DELETE FROM private.brilstash_internal_verifications WHERE installation_id='$target'"
check_race credential "INSERT INTO private.brilstash_credentials(installation_id,bearer_digest)
  VALUES ('$target',sha256(convert_to(repeat('q',43),'UTF8')))"
check_race activation "UPDATE private.brilstash_installations SET admission='open',activated_at=statement_timestamp(),
  active_generation_id='71000000-0000-4000-8000-000000000003' WHERE id='$target'"
check_race source_drift "UPDATE public.products SET slug='changed' WHERE slug='paged-1'"
bash "$root/brilstash/rotation-concurrency.sh"
