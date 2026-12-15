#!/usr/bin/env bash
set -euo pipefail

script_dir="$1"
fixture_root="$2"
fake_bin="$3"
applier="$4"
version=20261206220000
name=ogabassey_assurance_activation_and_legacy_linking
dir="$fixture_root/assurance"
mkdir -p "$dir"
file="$dir/${version}_$name.sql"
cp "$script_dir/../../supabase/migrations/${version}_$name.sql" "$file"

run_fixture() {
  PATH="$fake_bin:$PATH" MIGRATIONS_DIR="$dir" SUPABASE_ACCESS_TOKEN=test \
    SUPABASE_PROJECT_REF=test FAKE_QUERY_LOG="$fixture_root/$1.log" \
    FAKE_INITIAL_RESPONSE="$2" bash "$applier" >"$fixture_root/$1.out" 2>&1
}

run_fixture pending '[]'
# Keep every schema statement and grant, omit only the final merchant update.
sed '/^-- 7\. Backfill/,$d' "$file" >"$dir/expected.txt"
jq -es --rawfile expected "$dir/expected.txt" '
  length == 2 and (.[1].query |
    startswith("BEGIN;") and contains($expected) and
    (contains("shipping_insurance_opt_in_default") | not) and
    (contains("merchant_feature_settings") | not) and
    contains("INSERT INTO supabase_migrations.schema_migrations") and
    contains("20261206220000") and endswith("COMMIT;"))
' "$fixture_root/pending.log" >/dev/null || { echo 'Unexpected Assurance migration payload' >&2; exit 1; }

run_fixture recorded "$(jq -nc --arg version "$version" --arg name "$name" '[{$version,$name}]')"
jq -es 'length == 1' "$fixture_root/recorded.log" >/dev/null

echo 'SELECT 1;' >>"$file"
if run_fixture drift '[]'; then
  echo 'Expected Assurance source drift to fail before writing history' >&2
  exit 1
fi
jq -es 'length == 1' "$fixture_root/drift.log" >/dev/null
