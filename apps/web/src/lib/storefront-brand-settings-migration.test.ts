import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPOSITORY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../..'
);
const MIGRATIONS_DIR = join(REPOSITORY_ROOT, 'supabase/migrations');
const TARGET_MIGRATION =
  '20261207120000_storefront_brand_voice_and_seo_settings.sql';

function readMigration(filename: string): string {
  return readFileSync(join(MIGRATIONS_DIR, filename), 'utf8');
}

const MIGRATION_SOURCE = readMigration(TARGET_MIGRATION);
const PRIOR_MIGRATION_FILES = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql') && name < TARGET_MIGRATION)
  .sort();

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/**
 * Verifies against the full chronological migration chain prior to
 * `TARGET_MIGRATION` that:
 * 1. `expectedDefinitionFile` is the final `CREATE OR REPLACE FUNCTION` for
 *    `functionName` (no later migration supersedes it);
 * 2. Every anchor needle occurs the exact expected number of times in that
 *    definition; and
 * 3. No subsequent in-place `pg_get_functiondef` patch migration mutates or
 *    replaces any anchor needle before `TARGET_MIGRATION` executes.
 */
const CREATE_OR_REPLACE_FUNCTION_PATTERN =
  /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+(?:["\w]+\.)?"?(\w+)"?\s*\(/gi;

function definesFunction(sql: string, functionName: string): boolean {
  const target = functionName.toLowerCase();
  for (const match of sql.matchAll(CREATE_OR_REPLACE_FUNCTION_PATTERN)) {
    if (match[1]?.toLowerCase() === target) {
      return true;
    }
  }
  return false;
}

function assertAnchorsSurviveFullMigrationHistory(
  functionName: string,
  expectedDefinitionFile: string,
  anchors: Array<{ needle: string; expectedCount: number }>
) {
  const definitionFiles = PRIOR_MIGRATION_FILES.filter((file) =>
    definesFunction(readMigration(file), functionName)
  );
  expect(definitionFiles.at(-1)).toBe(expectedDefinitionFile);

  const definitionSql = readMigration(expectedDefinitionFile);
  for (const { needle, expectedCount } of anchors) {
    expect(countOccurrences(definitionSql, needle)).toBe(expectedCount);
  }

  const laterFiles = PRIOR_MIGRATION_FILES.filter(
    (file) => file > expectedDefinitionFile
  );
  for (const laterFile of laterFiles) {
    const sql = readMigration(laterFile);
    if (!sql.includes(functionName)) {
      continue;
    }
    for (const { needle } of anchors) {
      expect(
        sql.includes(needle),
        `Later migration ${laterFile} references ${functionName} and touches anchor: ${needle}`
      ).toBe(false);
    }
  }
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
      'GRANT SELECT (storefront_brand_settings), UPDATE (storefront_brand_settings)\n  ON TABLE public.merchants TO authenticated;'
    );
    expect(MIGRATION_SOURCE).not.toContain('TO anon, authenticated;');
    expect(MIGRATION_SOURCE).toContain(
      "pg_catalog.has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'SELECT')"
    );
    expect(MIGRATION_SOURCE).toContain(
      "pg_catalog.has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'UPDATE')"
    );

    const contractSql = readMigration(
      'tests/storefront_brand_settings_contract.sql'
    );
    expect(contractSql).toContain('resolve_storefront_public_snapshot_v2');
    expect(contractSql).toContain('insufficient_privilege');
    expect(contractSql).toContain('check_violation');
    expect(contractSql).toContain('SET LOCAL ROLE authenticated');
    expect(contractSql).toContain(
      "has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'UPDATE')"
    );
    expect(contractSql).toContain('INSERT INTO auth.users');
    expect(contractSql).toContain('cross-tenant UPDATE on merchant B');
    expect(contractSql).not.toContain('CREATE POLICY');
  });

  it('classifies storefront_brand_settings in both fail-closed merchant audit guards across full history', () => {
    const needle = "'template_id', 'trust_profile',";

    assertAnchorsSurviveFullMigrationHistory(
      'assert_merchant_identity_schema_classified_v2',
      '20260730000101_audit_merchant_identity_schema_guard.sql',
      [{ needle, expectedCount: 1 }]
    );
    assertAnchorsSurviveFullMigrationHistory(
      'audit_sensitive_merchant_configuration_change_v1',
      '20260730000300_audit_sensitive_merchant_configuration.sql',
      [{ needle, expectedCount: 1 }]
    );

    expect(MIGRATION_SOURCE).toContain(
      'private.assert_merchant_identity_schema_classified_v2()'
    );
    expect(MIGRATION_SOURCE).toContain(
      'private.audit_sensitive_merchant_configuration_change_v1()'
    );
  });

  it('projects storefront_brand_settings safely in published snapshot RPCs without anchor drift across all later migrations', () => {
    assertAnchorsSurviveFullMigrationHistory(
      'resolve_storefront_cached_merchant',
      '20260711100010_add_repairs_catalog_enabled_to_cached_merchant_rpc.sql',
      [
        {
          needle:
            "'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,",
          expectedCount: 1,
        },
      ]
    );
    assertAnchorsSurviveFullMigrationHistory(
      'resolve_storefront_public_snapshot_v2',
      '20261020042734_storefront_shared_cart_public_hints.sql',
      [
        {
          needle: "'trust_profile', resolved.merchant_data->'trust_profile',",
          expectedCount: 1,
        },
      ]
    );
    assertAnchorsSurviveFullMigrationHistory(
      'get_user_merchant_context',
      '20260714114000_expand_user_merchant_context_for_web_dashboard.sql',
      [{ needle: 'm.trust_profile,', expectedCount: 1 }]
    );

    const priorMerchantContextSql = readMigration(
      '20260714114000_expand_user_merchant_context_for_web_dashboard.sql'
    );
    for (const newlyProjected of [
      'm.storefront_brand_settings',
      'm.site_title',
      'm.site_tagline',
      'm.site_description',
    ]) {
      expect(priorMerchantContextSql).not.toContain(newlyProjected);
    }

    expect(MIGRATION_SOURCE).toContain(
      'public.resolve_storefront_public_snapshot_v2(text)'
    );
    expect(MIGRATION_SOURCE).toContain(
      "CASE WHEN pg_catalog.jsonb_typeof(resolved.merchant_data->'storefront_brand_settings') = 'object'"
    );
    expect(MIGRATION_SOURCE).toContain(
      'resolve_storefront_public_snapshot_v2 published-branch anchor drift'
    );
    expect(MIGRATION_SOURCE).toContain(
      'get_user_merchant_context anchor drift'
    );
    const publicSnapshotSql = readMigration(
      '20261020042734_storefront_shared_cart_public_hints.sql'
    );
    const publishedBranchPos = publicSnapshotSql.indexOf(
      'WHEN resolved.is_published THEN'
    );
    const trustProfilePos = publicSnapshotSql.indexOf(
      "'trust_profile', resolved.merchant_data->'trust_profile',"
    );
    const unpublishedElsePos = publicSnapshotSql.indexOf(
      'ELSE pg_catalog.jsonb_build_object('
    );
    expect(publishedBranchPos).toBeGreaterThan(-1);
    expect(trustProfilePos).toBeGreaterThan(publishedBranchPos);
    expect(trustProfilePos).toBeLessThan(unpublishedElsePos);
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

  it('extends the guarded storefront profile RPC anchors for site_title and site_tagline across full history', () => {
    assertAnchorsSurviveFullMigrationHistory(
      'update_merchant_identity_settings',
      '20260804000800_extend_merchant_identity_settings_storefront_profile.sql',
      [
        {
          needle:
            "'business_address', 'country', 'payout_currency', 'slug',\n       'site_description'",
          expectedCount: 2,
        },
        {
          needle:
            "  IF p_settings ? 'site_description'\n    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'site_description')) > 320 THEN\n    RAISE EXCEPTION 'invalid_site_description' USING ERRCODE = '22023';\n  END IF;",
          expectedCount: 1,
        },
        {
          needle:
            "         site_description = CASE\n           WHEN p_settings ? 'site_description'\n             THEN NULLIF(pg_catalog.btrim(p_settings ->> 'site_description'), '')\n           ELSE m.site_description\n         END,",
          expectedCount: 1,
        },
        {
          needle: "'site_description', m.site_description,",
          expectedCount: 1,
        },
      ]
    );

    expect(MIGRATION_SOURCE).toContain('invalid_site_title');
    expect(MIGRATION_SOURCE).toContain('invalid_site_tagline');
    expect(MIGRATION_SOURCE).toContain('> 60 THEN');
    expect(MIGRATION_SOURCE).toContain('> 90 THEN');
  });

  it('preserves every prior column in the merchant cache invalidation trigger and adds storefront_brand_settings', () => {
    const TRIGGER_COLUMNS_PATTERN =
      /CREATE TRIGGER merchants_enqueue_cache_invalidation_on_update\s+AFTER UPDATE OF\s+([\s\S]*?)\s+ON public\.merchants/i;
    const parseTriggerColumns = (sql: string): string[] => {
      const match = sql.match(TRIGGER_COLUMNS_PATTERN);
      expect(match).not.toBeNull();
      return (match?.[1] ?? '')
        .split(',')
        .map((column) => column.trim())
        .filter(Boolean)
        .sort();
    };

    const priorTriggerFiles = PRIOR_MIGRATION_FILES.filter((file) =>
      TRIGGER_COLUMNS_PATTERN.test(readMigration(file))
    );
    const latestPriorTriggerFile = priorTriggerFiles.at(-1);
    expect(latestPriorTriggerFile).toBe(
      '20260727170000_fix_cache_invalidation_outbox_fairness.sql'
    );

    const priorColumns = parseTriggerColumns(
      readMigration(latestPriorTriggerFile ?? '')
    );
    const nextColumns = parseTriggerColumns(MIGRATION_SOURCE);
    expect(nextColumns).toEqual(
      [...new Set([...priorColumns, 'storefront_brand_settings'])].sort()
    );
    expect(MIGRATION_SOURCE).toContain('DO $verify_contracts$');
    expect(MIGRATION_SOURCE).toContain(
      'post-apply security contract failed for %'
    );

    const contractSql = readMigration(
      'tests/storefront_brand_settings_contract.sql'
    );
    expect(contractSql).toContain(
      'merchants_enqueue_cache_invalidation_on_update'
    );
    expect(contractSql).toContain('get_user_merchant_context');
    expect(contractSql).toContain('cross-tenant SELECT on merchant B');
  });
});
