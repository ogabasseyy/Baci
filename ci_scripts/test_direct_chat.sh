#!/bin/bash
# Disposable database for the real storefront, inbox and PostgreSQL contract.
set -euo pipefail
cd "$(dirname "$0")/.."
socket="$(mktemp -d /tmp/baci-chat.XXXXXXXX)"
cleanup(){
  if [[ -e "$socket/db/postmaster.pid" ]]; then
    pg_ctl -D "$socket/db" -m fast -w stop || return
  fi
  rm -rf -- "$socket"
}
trap cleanup EXIT
initdb -U inbox_test -D "$socket/db" --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
pg_ctl -D "$socket/db" -o "-k $socket -h '' -p 55481" -l "$socket/log" -w start
psql -X -U inbox_test -h "$socket" -p 55481 postgres -v ON_ERROR_STOP=1 -f - -f supabase/migrations/20261218091000_direct_chat_inbox.sql -f supabase/migrations/20261218094500_direct_chat_delivery_receipt.sql -f supabase/migrations/20261218102500_direct_chat_read_receipt.sql -f supabase/migrations/20261218102800_direct_chat_reply_watermark.sql -f supabase/migrations/20261218105900_direct_chat_close_guard.sql -f supabase/migrations/20261218110500_direct_chat_customer_receipt.sql -f supabase/migrations/20261218110800_direct_chat_chunk_receipt.sql -f supabase/migrations/20261218110900_direct_chat_waiting_summary.sql -f supabase/migrations/20261218114500_direct_chat_waiting_window.sql -f supabase/migrations/20261218114600_direct_chat_queue_pages.sql <<'SQL'
create schema extensions;
create extension pgcrypto schema extensions;
create schema private;
create role anon login;
create role authenticated;
create table private.chat_event_server_secrets(secret text);
insert into private.chat_event_server_secrets values(repeat('x',40));
create table public.merchants(id uuid primary key);
insert into public.merchants values ('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
SQL
# Exercise the same exact-signature permission guard as full history replay.
psql -X -U inbox_test -h "$socket" -p 55481 postgres -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL client_min_messages=warning;
\ir supabase/tests/public_definer_function_exposure_allowlist.inc.sql
\ir supabase/tests/public_definer_function_exposure_allowlist_check.inc.sql
ROLLBACK;
SQL
cd apps/web
BACI_TEST_INBOX_SOCKET="$socket" ../../node_modules/.bin/vitest run --maxWorkers=1 src/app/api/chat/offline-local.test.ts
