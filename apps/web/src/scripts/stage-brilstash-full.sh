#!/usr/bin/env bash
# Scheduler entry point. No public endpoint, writes to Postgres or promotion.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
: "${PGSERVICE:?Set the scoped read-only operator service}"
: "${BRILSTASH_INSTALLATION_ID:?Set the installation UUID}"
: "${BRILSTASH_STAGE_DIR:?Set an absolute private output directory}"
[[ "$BRILSTASH_STAGE_DIR" = /* ]] || exit 2
[[ $# == 1 && ( $1 == --initial || $1 =~ ^[a-f0-9]{64}$ ) ]] || exit 2
mkdir -p "$BRILSTASH_STAGE_DIR"
# Finish the database read successfully before offering any bytes to staging.
source_file=$(mktemp "$BRILSTASH_STAGE_DIR/.source.XXXXXXXX")
trap 'rm -f "$source_file"' EXIT
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=60s' \
  psql -X -qAtw -v ON_ERROR_STOP=1 -v installation="$BRILSTASH_INSTALLATION_ID" \
  -f src/scripts/brilstash-full-source.sql > "$source_file"
pnpm --silent brilstash:stage-full "$BRILSTASH_STAGE_DIR" "$1" < "$source_file"
