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
sed '/^\\set brilstash_on_demand false/,$d' "$root/brilstash_catalogue_sources.sql" >"$tmp/tests/setup.sql"
printf '%s\n' '\set brilstash_on_demand true' '\ir brilstash/paged-reader.inc.sql' >>"$tmp/tests/setup.sql"
sed -i.bak '/^\\ir full-feed.inc.sql/,$d' "$tmp/tests/brilstash/paged-reader.inc.sql"
printf '%s\n' '\ir full-feed.inc.sql' '\endif' >>"$tmp/tests/brilstash/paged-reader.inc.sql"
sed -i.bak '/^\\ir automatic.inc.sql/,$d' "$tmp/tests/brilstash/full-feed.inc.sql"
echo '\ir automatic.inc.sql' >>"$tmp/tests/brilstash/full-feed.inc.sql"
sed -i.bak '/^DO /,$d' "$tmp/tests/brilstash/automatic.inc.sql"
echo 'COMMIT;' >>"$tmp/tests/brilstash/automatic.inc.sql"
"${sql[@]}" -f "$tmp/tests/setup.sql" >"$tmp/setup.log"
"${sql[@]}" >"$tmp/locker" <<SQL &
BEGIN;
SET LOCAL statement_timeout='30s';
SELECT 1 FROM private.brilstash_rotation FOR UPDATE;
SELECT 1 FROM private.brilstash_full_releases FOR UPDATE;
\! touch "$tmp/ready"
DO \$\$
BEGIN
 WHILE NOT EXISTS (SELECT FROM pg_locks WHERE NOT granted
   AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) LOOP
   PERFORM pg_sleep(0.05);
 END LOOP;
END \$\$;
UPDATE private.brilstash_credentials SET expires_at=clock_timestamp()
 WHERE id IN (SELECT credential_id FROM private.brilstash_full_releases);
COMMIT;
SQL
writer=$!
for i in {1..100}; do
  [[ -f "$tmp/ready" ]] && break
  sleep 0.02
done
[[ -f "$tmp/ready" ]]
"${sql[@]}" -c "SET statement_timeout='1s'; SET fixture.publish_window='open';
SELECT private.rotate_brilstash(jsonb_build_object('installationId',installation_id,'pilotDigest',pilot_digest,'sourceTime',statement_timestamp(),'products',jsonb_set(products,'{0,title}',to_jsonb('changed'::text)),'identities',identities)::text,digest,'unused','unused') FROM private.brilstash_full_releases" >"$tmp/outcome"
PGAPPNAME=rotation_reader "${sql[@]}" -c "SELECT fixture.full_page(2)->>'status'" >"$tmp/result" &
reader=$!
wait "$reader"
wait "$writer"
grep -qx deferred "$tmp/outcome"
grep -qx unavailable "$tmp/result"
