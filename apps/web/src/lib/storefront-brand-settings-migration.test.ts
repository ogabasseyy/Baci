import { createHash } from 'node:crypto';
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
const REPLAY_REGISTRY_DIR = join(
  REPOSITORY_ROOT,
  'apps/web/tools/db/replay-registry/20261207120000_storefront_brand_voice_and_seo_settings'
);

function readMigration(filename: string): string {
  return readFileSync(join(MIGRATIONS_DIR, filename), 'utf8');
}

const MIGRATION_SOURCE = readMigration(TARGET_MIGRATION);
const PRIOR_MIGRATION_FILES = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql') && name < TARGET_MIGRATION)
  .sort();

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

describe('storefront brand voice and SEO settings migration', () => {
  it('uses direct CREATE OR REPLACE FUNCTION definitions with zero pg_get_functiondef string patching', () => {
    expect(MIGRATION_SOURCE).not.toContain('pg_get_functiondef(');
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION private.assert_merchant_identity_schema_classified_v2()'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION private.audit_sensitive_merchant_configuration_change_v1()'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION public.resolve_storefront_cached_merchant('
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION public.resolve_storefront_public_snapshot_v2('
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION public.get_user_merchant_context()'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION private.update_merchant_identity_settings_impl('
    );
    expect(MIGRATION_SOURCE).toContain(
      'FROM PUBLIC, anon, authenticated, service_role;'
    );
    expect(MIGRATION_SOURCE).toContain(
      "'service_role',\n      'private.update_merchant_identity_settings_impl(uuid,jsonb,timestamptz)'"
    );
  });

  it('enforces schema CHECK, authenticated-only grants, and DB replay registry integrity', () => {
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
      'REVOKE SELECT (storefront_brand_settings)\n  ON TABLE public.merchants FROM PUBLIC, anon, authenticated;'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION private.guard_storefront_brand_settings_update()'
    );
    expect(MIGRATION_SOURCE).toContain(
      'storefront_brand_settings_update_not_authorized'
    );
    expect(MIGRATION_SOURCE).not.toContain('TO anon, authenticated;');
    expect(MIGRATION_SOURCE).not.toContain(
      'GRANT SELECT (storefront_brand_settings)'
    );
    expect(MIGRATION_SOURCE).toContain(
      "pg_catalog.has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'SELECT')"
    );
    expect(MIGRATION_SOURCE).toContain(
      "OR pg_catalog.has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'SELECT')"
    );
    expect(MIGRATION_SOURCE).toContain(
      'authenticated UPDATE privilege on storefront_brand_settings requires enabled BEFORE UPDATE guard_storefront_brand_settings_update trigger'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE TRIGGER guard_storefront_brand_settings_insert'
    );
    expect(MIGRATION_SOURCE).toContain(
      'storefront_brand_settings_insert_not_authorized'
    );

    const actualSha = createHash('sha256')
      .update(MIGRATION_SOURCE)
      .digest('hex');
    const pendingSources = readFileSync(
      join(REPLAY_REGISTRY_DIR, 'pending-sources.txt'),
      'utf8'
    ).trim();
    const expectedPendingSources = readFileSync(
      join(REPLAY_REGISTRY_DIR, 'expected-pending-sources.txt'),
      'utf8'
    ).trim();
    const sqlChecks = readFileSync(
      join(REPLAY_REGISTRY_DIR, 'sql-checks.txt'),
      'utf8'
    ).trim();

    expect(pendingSources).toBe(`${actualSha} ${TARGET_MIGRATION}`);
    expect(expectedPendingSources).toBe(pendingSources);
    expect(sqlChecks).toBe(
      'supabase/migrations/tests/storefront_brand_settings_contract.sql'
    );

    const contractSql = readMigration(
      'tests/storefront_brand_settings_contract.sql'
    );
    expect(contractSql).toContain('resolve_storefront_public_snapshot_v2');
    expect(contractSql).toContain('insufficient_privilege');
    expect(contractSql).toContain('check_violation');
    expect(contractSql).toContain('SET LOCAL ROLE authenticated');
    expect(contractSql).toContain('INSERT INTO auth.users');
    expect(contractSql).toContain('cross-tenant UPDATE on merchant B');
    expect(contractSql).not.toContain('CREATE POLICY');
  });

  it('retains every upstream patch in direct CREATE OR REPLACE definitions without silent reverts', () => {
    // Verify no newer migration on main superseded these base definitions unexpectedly.
    expect(
      PRIOR_MIGRATION_FILES.filter((file) =>
        definesFunction(
          readMigration(file),
          'assert_merchant_identity_schema_classified_v2'
        )
      ).at(-1)
    ).toBe('20260730000101_audit_merchant_identity_schema_guard.sql');
    expect(
      PRIOR_MIGRATION_FILES.filter((file) =>
        definesFunction(
          readMigration(file),
          'audit_sensitive_merchant_configuration_change_v1'
        )
      ).at(-1)
    ).toBe('20260730000300_audit_sensitive_merchant_configuration.sql');
    expect(
      PRIOR_MIGRATION_FILES.filter((file) =>
        definesFunction(
          readMigration(file),
          'resolve_storefront_cached_merchant'
        )
      ).at(-1)
    ).toBe(
      '20260711100010_add_repairs_catalog_enabled_to_cached_merchant_rpc.sql'
    );
    expect(
      PRIOR_MIGRATION_FILES.filter((file) =>
        definesFunction(
          readMigration(file),
          'resolve_storefront_public_snapshot_v2'
        )
      ).at(-1)
    ).toBe('20261020042734_storefront_shared_cart_public_hints.sql');
    expect(
      PRIOR_MIGRATION_FILES.filter((file) =>
        definesFunction(readMigration(file), 'get_user_merchant_context')
      ).at(-1)
    ).toBe('20260714114000_expand_user_merchant_context_for_web_dashboard.sql');
    expect(
      PRIOR_MIGRATION_FILES.filter((file) =>
        definesFunction(
          readMigration(file),
          'update_merchant_identity_settings'
        )
      ).at(-1)
    ).toBe(
      '20260804000800_extend_merchant_identity_settings_storefront_profile.sql'
    );

    // Every post-base upstream patch must be preserved verbatim in the direct replacements:
    for (const preservedUpstreamFeature of [
      "'chatgpt_pixel_id', fs.chatgpt_pixel_id",
      "'twitter_event_ids', fs.twitter_event_ids",
      "'oxygen_enabled', fs.oxygen_enabled",
      'public.domain_provider_bindings AS b_del',
      "'growth_integrations_enabled'",
      "'edge_anonymous_cart'",
      "'facebook_capi_token_configured'",
      "'ga4_api_secret_configured'",
      '20261031120000_require_complete_merchant_contact_phones.sql',
    ]) {
      expect(MIGRATION_SOURCE).toContain(preservedUpstreamFeature);
    }

    // Unpublished minimization: storefront_brand_settings appears strictly in the published branch of resolve_storefront_public_snapshot_v2.
    const snapshotStart = MIGRATION_SOURCE.indexOf(
      'CREATE OR REPLACE FUNCTION public.resolve_storefront_public_snapshot_v2('
    );
    const snapshotEnd = MIGRATION_SOURCE.indexOf(
      'ALTER FUNCTION public.resolve_storefront_public_snapshot_v2(text)',
      snapshotStart
    );
    const snapshotSql = MIGRATION_SOURCE.slice(snapshotStart, snapshotEnd);
    const publishedPos = snapshotSql.indexOf('WHEN resolved.is_published THEN');
    const brandPos = snapshotSql.indexOf("'storefront_brand_settings', CASE");
    const unpublishedElsePos = snapshotSql.indexOf(
      'ELSE pg_catalog.jsonb_build_object('
    );
    expect(publishedPos).toBeGreaterThan(-1);
    expect(brandPos).toBeGreaterThan(publishedPos);
    expect(brandPos).toBeLessThan(unpublishedElsePos);

    // New identity RPC fields & caps, settings-gated staff projection, and presence-only audit trail are present.
    expect(MIGRATION_SOURCE).toContain(
      "'storefront_brand_settings', pg_catalog.jsonb_build_object('present', OLD.storefront_brand_settings IS NOT NULL AND OLD.storefront_brand_settings NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb))"
    );
    expect(MIGRATION_SOURCE).toContain(
      "'storefront_brand_settings', pg_catalog.jsonb_build_object('present', NEW.storefront_brand_settings IS NOT NULL AND NEW.storefront_brand_settings NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb))"
    );
    expect(MIGRATION_SOURCE).not.toContain(
      "'storefront_brand_settings', NULLIF(OLD.storefront_brand_settings"
    );
    expect(MIGRATION_SOURCE).toContain(
      'CASE WHEN v_is_owner OR v_can_settings\n        THEN m.storefront_brand_settings END AS storefront_brand_settings,'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CASE WHEN v_is_owner OR v_can_settings\n        THEN m.site_title END AS site_title,'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CASE WHEN v_is_owner OR v_can_settings\n        THEN m.site_tagline END AS site_tagline,'
    );
    expect(MIGRATION_SOURCE).toContain(
      'CASE WHEN v_is_owner OR v_can_settings\n        THEN m.site_description END AS site_description,'
    );
    expect(MIGRATION_SOURCE).toContain(
      "'app.storefront_brand_settings_update_authorized'"
    );
    expect(MIGRATION_SOURCE).toContain(
      "PERFORM pg_catalog.set_config(\n        'app.storefront_brand_settings_update_authorized',\n        '',\n        true\n      );"
    );
    expect(MIGRATION_SOURCE).toContain("IF current_user = 'service_role' THEN");
    expect(MIGRATION_SOURCE).toContain("IF current_user = 'postgres'");
    expect(MIGRATION_SOURCE).toContain(
      "public.check_staff_permission(\n        (SELECT auth.uid()),\n        NEW.id,\n        'settings',\n        'edit'\n      )"
    );
    expect(MIGRATION_SOURCE).toContain('invalid_site_title');
    expect(MIGRATION_SOURCE).toContain('invalid_site_tagline');
    expect(MIGRATION_SOURCE).toContain('> 60 THEN');
    expect(MIGRATION_SOURCE).toContain('> 90 THEN');
    expect(MIGRATION_SOURCE).not.toContain("EXECUTE 'CREATE OR REPLACE");
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION private.update_merchant_identity_settings_impl('
    );
    expect(MIGRATION_SOURCE).toContain(
      'FROM PUBLIC, anon, authenticated, service_role;'
    );
    expect(MIGRATION_SOURCE).toContain(
      "'service_role',\n      'private.update_merchant_identity_settings_impl(uuid,jsonb,timestamptz)'"
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION builder_authorization.guarded_merchant_identity_settings('
    );
    expect(MIGRATION_SOURCE).toContain(
      'CREATE OR REPLACE FUNCTION public.update_merchant_identity_settings('
    );
    expect(MIGRATION_SOURCE).toContain("AND t.tgenabled IN ('O', 'A')");
  });

  it('preserves every prior column in the merchant cache invalidation trigger and verifies security contracts', () => {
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
      "ARRAY['search_path=', 'search_path=\"\"']"
    );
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
    expect(contractSql).toContain('merchant.configuration.update');
  });
});
