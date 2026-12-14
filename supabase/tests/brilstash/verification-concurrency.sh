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
  PERFORM pg_sleep(3);
  RETURN true;
END $$;
SQL
# End the outer script at that include without changing the regular rollback suite.
sed '/^\\ir internal-verification.inc.sql/,$d' "$root/brilstash/paged-reader.inc.sql" >"$tmp/tests/brilstash/paged-reader.inc.sql"
printf '%s\n' '\ir internal-verification.inc.sql' '\endif' >>"$tmp/tests/brilstash/paged-reader.inc.sql"
sed '/^\\set brilstash_on_demand false/,$d' "$root/brilstash_catalogue_sources.sql" >"$tmp/tests/setup.sql"
printf '%s\n' '\set brilstash_on_demand true' '\ir brilstash/paged-reader.inc.sql' >>"$tmp/tests/setup.sql"
"${sql[@]}" -f "$tmp/tests/setup.sql" >"$tmp/setup.log"
PGAPPNAME=verification_reader "${sql[@]}" -c "BEGIN READ ONLY; SET LOCAL ROLE anon;
  SELECT fixture.read_brilstash_page('verify_' || repeat('b',64),1,100,250000)->>'status'; COMMIT" >"$tmp/result" &
reader=$!
# Only revoke once the other backend is inside payload validation.
for i in {1..60}; do
  waiting=$("${sql[@]}" -c "SELECT count(*) FROM pg_stat_activity WHERE application_name='verification_reader' AND wait_event='PgSleep'")
  [[ "$waiting" == 1 ]] && break
  sleep 0.05
done
[[ "$waiting" == 1 ]] || { echo 'Reader failed to reach validation' >&2; exit 1; }
deleted=$("${sql[@]}" -c 'DELETE FROM private.brilstash_internal_verifications RETURNING 1')
[[ "$deleted" == 1 ]]
wait "$reader"
grep -qx unauthorized "$tmp/result" || { echo 'Concurrent revocation ignored' >&2; exit 1; }
echo 'Concurrent revocation denied'
