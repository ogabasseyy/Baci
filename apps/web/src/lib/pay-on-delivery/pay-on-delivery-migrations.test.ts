import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(process.cwd(), '../..');
const rulesMigrationPath = resolve(
  repoRoot,
  'supabase/migrations/20261202090000_add_pay_on_delivery_catalog_rules.sql'
);
const enforcementMigrationPath = resolve(
  repoRoot,
  'supabase/migrations/20261202091000_enforce_pay_on_delivery_catalog_and_partial_cart.sql'
);

const rulesSql = readFileSync(rulesMigrationPath, 'utf8');
const enforcementSql = readFileSync(enforcementMigrationPath, 'utf8');

describe('Pay on Delivery Phase 1 migrations contract', () => {
  it('defines settings and rules tables with RLS, indexes, and behavior-preserving seed', () => {
    expect(rulesSql).toContain(
      'CREATE TABLE IF NOT EXISTS public.pay_on_delivery_settings'
    );
    expect(rulesSql).toContain(
      'CREATE TABLE IF NOT EXISTS public.pay_on_delivery_rules'
    );
    expect(rulesSql).toContain(
      'ALTER TABLE public.pay_on_delivery_settings ENABLE ROW LEVEL SECURITY'
    );
    expect(rulesSql).toContain(
      'ALTER TABLE public.pay_on_delivery_rules ENABLE ROW LEVEL SECURITY'
    );
    expect(rulesSql).toContain('idx_pod_rules_active_target');
    expect(rulesSql).toContain('idx_pod_rules_product_id');
    expect(rulesSql).toContain('idx_pod_rules_brand_id');
    expect(rulesSql).toContain('idx_pod_rules_category_id');
    expect(rulesSql).toContain('WHERE mfs.pay_on_delivery_enabled IS TRUE');
    expect(rulesSql).toContain("SET search_path = ''");
    expect(rulesSql).not.toMatch(
      /GRANT\s+(INSERT|UPDATE|DELETE|ALL)\s+ON\s+TABLE\s+public\.pay_on_delivery_/i
    );
  });

  it('keeps evaluator private and grants only intended public RPCs', () => {
    expect(rulesSql).toContain(
      'REVOKE ALL ON FUNCTION private.evaluate_pay_on_delivery_catalog_v1'
    );
    expect(rulesSql).toContain(
      'GRANT EXECUTE ON FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1'
    );
    expect(rulesSql).toContain(
      'GRANT EXECUTE ON FUNCTION public.update_pay_on_delivery_settings_v1'
    );
    expect(rulesSql).toContain(
      'GRANT EXECUTE ON FUNCTION public.upsert_pay_on_delivery_rule_v1'
    );
    expect(rulesSql).toContain(
      'GRANT EXECUTE ON FUNCTION public.delete_pay_on_delivery_rule_v1'
    );
    expect(rulesSql).toContain(
      'CREATE TRIGGER trg_merchant_feature_settings_pod_version'
    );
    expect(rulesSql).toContain(
      'CREATE TRIGGER trg_merchants_sync_pod_currency'
    );
    expect(rulesSql).toContain('matched_category_depths AS (');
    expect(rulesSql).toContain('ORDER BY cm.priority ASC, cm.tree_depth DESC');
    expect(rulesSql).toContain("(elem ->> 'negotiatedPrice')::numeric >= 0");
    expect(rulesSql).not.toContain("(elem ->> 'negotiatedPrice')::numeric > 0");
  });

  it('installs order enforcement triggers and optional partial-line cart checkout safely', () => {
    expect(enforcementSql).toContain(
      'CREATE TRIGGER orders_enforce_pay_on_delivery_policy'
    );
    expect(enforcementSql).toContain(
      'CREATE TABLE IF NOT EXISTS private.pay_on_delivery_order_validation_queue'
    );
    expect(enforcementSql).toContain(
      'CREATE CONSTRAINT TRIGGER pay_on_delivery_order_validation_queue_enforce'
    );
    expect(enforcementSql).toContain(
      'CREATE TRIGGER orders_enforce_pay_on_delivery_catalog_rules'
    );
    expect(enforcementSql).toContain(
      'CREATE TRIGGER order_items_enforce_pay_on_delivery_catalog_rules'
    );
    expect(enforcementSql).toContain('DEFERRABLE INITIALLY DEFERRED');
    expect(enforcementSql).toContain(
      'is_storefront_pod_order_idempotency_hash'
    );
    expect(enforcementSql).toContain(
      'ADD COLUMN IF NOT EXISTS selected_line_ids uuid[]'
    );
    expect(enforcementSql).toContain(
      'public.commerce_cart_prepare_checkout_subset'
    );
    expect(enforcementSql).toContain('TO commerce_cart_shopper, service_role;');
    expect(enforcementSql).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.commerce_cart_prepare_checkout_subset[^;]*\bauthenticated\b/i
    );
    expect(enforcementSql).toContain('pg_catalog.pg_get_functiondef');
    expect(enforcementSql).toContain('baci_transaction_discount');
    expect(enforcementSql).toContain('vatRelief');
    expect(enforcementSql).toContain(
      'SELECT 1 FROM public.products AS p WHERE p.id = OLD.product_id'
    );
    expect(enforcementSql).toContain(
      'CREATE OR REPLACE FUNCTION cart_checkout_recovery_private.reconcile_checkout(p_method text)'
    );
    expect(enforcementSql).toContain('checkout.selected_line_ids IS NOT NULL');
  });
});
