import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPOSITORY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../..'
);

function readMigration(filename: string): string {
  return readFileSync(
    join(REPOSITORY_ROOT, 'supabase/migrations', filename),
    'utf8'
  );
}

const MIGRATION_SOURCE = readMigration(
  '20261207120000_storefront_brand_voice_and_seo_settings.sql'
);

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('storefront brand voice and SEO settings migration', () => {
  it('stays within the 300-line migration budget, enforces schema CHECK, and limits direct SELECT grant to authenticated', () => {
    expect(MIGRATION_SOURCE.split('\n').length).toBeLessThanOrEqual(300);
    expect(MIGRATION_SOURCE).toContain(
      "ADD COLUMN IF NOT EXISTS storefront_brand_settings jsonb NOT NULL DEFAULT '{}'::jsonb"
    );
    expect(MIGRATION_SOURCE).toContain(
      "pg_catalog.jsonb_typeof(storefront_brand_settings) = 'object'"
    );
    expect(MIGRATION_SOURCE).toContain("'allow_agent_discovery'");
    expect(MIGRATION_SOURCE).toContain('<= 40))');
    expect(MIGRATION_SOURCE).toContain('<= 400)));');
    expect(MIGRATION_SOURCE).toContain(
      'GRANT SELECT (storefront_brand_settings) ON TABLE public.merchants TO authenticated;'
    );
    expect(MIGRATION_SOURCE).not.toContain('TO anon, authenticated;');
    expect(MIGRATION_SOURCE).toContain(
      "pg_catalog.has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'SELECT')"
    );

    const contractSql = readMigration(
      'tests/storefront_brand_settings_contract.sql'
    );
    expect(contractSql).toContain('resolve_storefront_public_snapshot_v2');
    expect(contractSql).toContain('insufficient_privilege');
    expect(contractSql).toContain('check_violation');
  });

  it('classifies storefront_brand_settings in both fail-closed merchant audit guards', () => {
    const identityGuardSql = readMigration(
      '20260730000101_audit_merchant_identity_schema_guard.sql'
    );
    const sensitiveAuditSql = readMigration(
      '20260730000300_audit_sensitive_merchant_configuration.sql'
    );
    const needle = "'template_id', 'trust_profile',";

    expect(MIGRATION_SOURCE).toContain(
      'private.assert_merchant_identity_schema_classified_v2()'
    );
    expect(MIGRATION_SOURCE).toContain(
      'private.audit_sensitive_merchant_configuration_change_v1()'
    );
    expect(countOccurrences(identityGuardSql, needle)).toBe(1);
    expect(countOccurrences(sensitiveAuditSql, needle)).toBe(1);
  });

  it('projects storefront_brand_settings safely in published snapshot RPCs without secret leaks', () => {
    const cachedMerchantSql = readMigration(
      '20260711100010_add_repairs_catalog_enabled_to_cached_merchant_rpc.sql'
    );
    const publicSnapshotSql = readMigration(
      '20261020042734_storefront_shared_cart_public_hints.sql'
    );
    const userContextSql = readMigration(
      '20260714114000_expand_user_merchant_context_for_web_dashboard.sql'
    );

    const cachedNeedle =
      "'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,";
    const snapshotNeedle =
      "'trust_profile', resolved.merchant_data->'trust_profile',";
    const contextNeedle = 'm.trust_profile,';

    expect(countOccurrences(cachedMerchantSql, cachedNeedle)).toBe(1);
    expect(countOccurrences(publicSnapshotSql, snapshotNeedle)).toBe(1);
    expect(countOccurrences(userContextSql, contextNeedle)).toBe(1);

    expect(MIGRATION_SOURCE).toContain(
      'public.resolve_storefront_public_snapshot_v2(text)'
    );
    expect(MIGRATION_SOURCE).toContain(
      "CASE WHEN resolved.is_published AND pg_catalog.jsonb_typeof(resolved.merchant_data->'storefront_brand_settings') = 'object'"
    );
    expect(MIGRATION_SOURCE).not.toContain(
      "COALESCE(resolved.merchant_data->'storefront_brand_settings', '{}'::jsonb)"
    );
    expect(MIGRATION_SOURCE).toContain(
      "ARRAY['search_path=', 'search_path=\"\"']"
    );
    expect(MIGRATION_SOURCE).toContain('v_is_secdef IS DISTINCT FROM true');
    expect(MIGRATION_SOURCE).not.toContain("'facebook_capi_token'");
    expect(MIGRATION_SOURCE).not.toContain("'paypal_client_secret'");
    expect(MIGRATION_SOURCE).not.toContain("'paystack_subaccount_code', m.");
    expect(MIGRATION_SOURCE).not.toMatch(/SELECT\s+\*/i);
  });

  it('extends the guarded storefront profile RPC anchors for site_title and site_tagline', () => {
    const identityRpcSql = readMigration(
      '20260804000800_extend_merchant_identity_settings_storefront_profile.sql'
    );
    const keysNeedle =
      "'business_address', 'country', 'payout_currency', 'slug',\n       'site_description'";
    const lenNeedle =
      "  IF p_settings ? 'site_description'\n    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'site_description')) > 320 THEN\n    RAISE EXCEPTION 'invalid_site_description' USING ERRCODE = '22023';\n  END IF;";
    const setNeedle =
      "         site_description = CASE\n           WHEN p_settings ? 'site_description'\n             THEN NULLIF(pg_catalog.btrim(p_settings ->> 'site_description'), '')\n           ELSE m.site_description\n         END,";
    const retNeedle = "'site_description', m.site_description,";

    expect(countOccurrences(identityRpcSql, keysNeedle)).toBe(2);
    expect(countOccurrences(identityRpcSql, lenNeedle)).toBe(1);
    expect(countOccurrences(identityRpcSql, setNeedle)).toBe(1);
    expect(countOccurrences(identityRpcSql, retNeedle)).toBe(1);

    expect(MIGRATION_SOURCE).toContain('invalid_site_title');
    expect(MIGRATION_SOURCE).toContain('invalid_site_tagline');
    expect(MIGRATION_SOURCE).toContain('> 60 THEN');
    expect(MIGRATION_SOURCE).toContain('> 90 THEN');
  });

  it('includes storefront_brand_settings in the merchant cache invalidation trigger', () => {
    expect(MIGRATION_SOURCE).toContain(
      'CREATE TRIGGER merchants_enqueue_cache_invalidation_on_update'
    );
    expect(MIGRATION_SOURCE).toContain(
      'trust_profile, storefront_brand_settings, payout_currency'
    );
    expect(MIGRATION_SOURCE).toContain('DO $verify_contracts$');
    expect(MIGRATION_SOURCE).toContain(
      'post-apply security contract failed for %'
    );
  });
});
