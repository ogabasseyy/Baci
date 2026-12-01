#!/usr/bin/env bash

set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/../.." && pwd)"

cd "$repo_root"

node --test "$script_dir/checkout-recovery-atomic-release.test.mjs" "$script_dir/security-pr-scope.test.mjs" "$script_dir/security-analysis-diagnostics.test.mjs" "$script_dir/recovery-release-approval.test.mjs" "$script_dir/semgrepignore-production-coverage.test.mjs"

node --test "$repo_root/supabase/tests/mcp-guest-oauth-records.test.mjs"

# One node --test run: it runs these files in parallel (one process each). They only parse
# migration SQL text, so they share nothing. These 48 files used to run as 50 sequential calls
# (two were listed twice), which took ~2 min of the job.
# At most 4 files at once (the hosted runner's cores), which bounds peak memory.
node --test --test-concurrency=4 \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_sql_parser.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_nested_queries.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_availability.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_availability_narrowing.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_locks.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_branches.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_decrements.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_decrement_null_stock.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_decrement_guards.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_decrement_guards_branches.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_ddl.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_dynamic_ddl.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_dynamic_ddl_assignment.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_predicates.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_release.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_release_scope.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_review.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_claim.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_needed_count.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_claim_excess_release.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_claim_reachability.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_confirmation.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_confirmation_projection.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_confirmation_reachability.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_hold_eligibility.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_parser.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_roles.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_lifecycle.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_special_roles.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_execution.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_execution_lifecycle.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_execution_recreation.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_execution_session_scope.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privilege_execution_grant_scope.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_definition_patches.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_claim_shortage.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_confirmation_item_order.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privileges.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privileges_default_grants.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_privileges_release.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_claim_branches.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_confirmation_branches.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_public_wrappers.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_release_transitions.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_release_locks.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_sold_release.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_control_flow.test.mjs" \
  "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract_zero_row.test.mjs"
node --test "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_contract.test.mjs"
node --test "$repo_root/supabase/tests/serialized_variant_inventory_concurrency_fixture_functions.test.mjs"
bash "$script_dir/apply-pending-migrations.test.sh"
bash "$script_dir/apply-pending-migrations-max-version.test.sh"
bash "$script_dir/apply-pending-migrations-gigl-history.test.sh"
node --test "$script_dir/repair-sales-migration-collision.test.mjs"
node --test "$script_dir/repair-sales-migration-collision.sql.test.mjs"
node --test "$script_dir/shipping-policy-audit-repair.test.mjs" "$script_dir/shipping-policy-audit-repair.sql.test.mjs"
node --test "$script_dir/checkout-reuse-ambiguous-id.sql.test.mjs"
python3 "$repo_root/supabase/tests/run_commerce_cart_checkout_add_identity.py"
bash "$script_dir/deferred-production-migrations.test.sh"
node --test "$script_dir/gift-card-pilot-atomic-release.test.mjs"
bash "$script_dir/apply-pending-migrations-version-collision.test.sh"
bash "$script_dir/historical-migration-repair-spec.test.sh"
bash "$script_dir/historical-migration-repair-backfill.test.sh"
bash "$repo_root/supabase/tests/run-serialized-variant-inventory-concurrency-test.sh"
bash "$repo_root/supabase/tests/run-storefront-order-private-schema-boundary-test.sh"
node "$repo_root/supabase/tests/run-order-shipment-booking-permissions-test.mjs"
BACI_SHIPPING_QUOTE_POSTGRES=1 pnpm --filter @baci/web exec vitest run src/lib/shipping/shipping-quote-route-proof.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-concurrency.postgres.test.ts src/lib/shipping/prepare-checkout-shipping-recovery.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-acl.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-quantity.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-aliases.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-delivery.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-retry.postgres.test.ts src/lib/shipping/gigl-wallet-staff-access.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-backstop.postgres.test.ts src/lib/shipping/customer-checkout-shipping-recovery-reconciliation.postgres.test.ts src/lib/shipping/gigl-price-round-100.postgres.test.ts src/lib/shipping/gigl-external-waybill-link.postgres.test.ts
bash "$repo_root/supabase/tests/run-paystack-reference-claim-concurrency-test.sh"
bash "$repo_root/supabase/tests/run-merchant-invoice-partial-payment-review-index-test.sh"
bash "$repo_root/supabase/tests/run-gigl-tracking-retry-repair-test.sh"
bash "$repo_root/supabase/tests/run-gigl-monitor-backfill-repair-test-runner.test.sh"
bash "$repo_root/supabase/tests/run-gigl-monitor-backfill-repair-test.sh"
node --test "$script_dir/split-sql-statements.test.mjs"

bash "$script_dir/storefront-facet-timestamp.test.sh"
