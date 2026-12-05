#!/usr/bin/env bash
set -euo pipefail

worktree="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fixtures="$worktree/tools/test"
postgres_bin="${POSTGRES_BIN:-/opt/homebrew/opt/postgresql@18/bin}"
scratch="$(mktemp -d /tmp/baci-santa-sql.XXXXXX)"
socket="$scratch/socket"
port="${POSTGRES_PORT:-55471}"
cleanup() {
  if [[ -f "$scratch/pgdata/postmaster.pid" ]]; then
    "$postgres_bin/pg_ctl" -D "$scratch/pgdata" -m immediate stop >/dev/null 2>&1 || true
  fi
  find "$scratch" -depth -delete
}
trap cleanup EXIT INT TERM

mkdir "$socket"
# Keep Unicode character classes available for the production letter contract.
"$postgres_bin/initdb" -D "$scratch/pgdata" -A trust -U santa_harness \
  --locale-provider=builtin --builtin-locale=C.UTF-8 --encoding=UTF8 >/dev/null
"$postgres_bin/pg_ctl" -D "$scratch/pgdata" -o "-k '$socket' -h '' -p $port" -l "$scratch/pg.log" start >/dev/null
psql=("$postgres_bin/psql" -Xq -v ON_ERROR_STOP=1 -h "$socket" -p "$port" -U santa_harness -d postgres)

"${psql[@]}" -f "$fixtures/santa-savings-local-schema.sql"

"${psql[@]}" -f "$worktree/supabase/migrations/20261008095400_legacy_savings_primary_capacity_fence.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261105190000_fix_savings_goal_create_null_status.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204110000_santa_savings_challenge.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204110001_santa_savings_letter_rpcs.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204173520_honor_santa_savings_discovery_settings.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204174559_release_unsent_santa_savings_debit_claims.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204191407_fence_and_recover_santa_debit_preparations.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204193100_guard_santa_debit_live_amount_and_receipt.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204195045_retire_expired_prior_day_santa_debits.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204195614_expose_santa_savings_exact_cutoff.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204204644_authorize_santa_debits_with_worker_receipt.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204210642_reconcile_stale_santa_debit_authorizations.sql"
"${psql[@]}" -f "$worktree/supabase/migrations/20261204221111_expose_santa_savings_exact_opening.sql"

# Keep the enrollment, settlement and staff checks in one session and transaction.
"${psql[@]}" \
  -f "$fixtures/santa-savings-local-enrollment.sql" \
  -f "$fixtures/santa-savings-local-letter-settlement.sql" \
  -f "$fixtures/santa-savings-local-staff.sql"

printf 'Santa Savings SQL contract passed.\n'
