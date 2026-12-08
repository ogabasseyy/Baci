-- REGRESSION TEST: storefront_brand_settings anon containment, published-only
-- snapshot projection, and DB-level JSONB schema validation constraint.
-- Registered in apps/web/tools/db/replay-registry/20261207120000_storefront_brand_voice_and_seo_settings/sql-checks.txt
-- for automated CI DB Replay (`pnpm --filter @baci/web db:replay:chronological --sql-check-registry apps/web/tools/db/replay-registry`).

BEGIN ISOLATION LEVEL REPEATABLE READ;

-- Seed fixtures as the superuser replay session (only setting the JWT claim
-- role for merchant insert guards, matching the other DB replay suites).
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

-- 1. Seed two distinct auth owners plus one published and one unpublished merchant.
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  (
    '9b9b9b9b-0000-4000-8000-0000000000a1',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'brand-owner-a@example.com',
    'test',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-0000000000a2',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'brand-owner-b@example.com',
    'test',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-0000000000a3',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'brand-inventory-staff@example.com',
    'test',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-0000000000a4',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'brand-settings-staff@example.com',
    'test',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-0000000000a5',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'brand-view-staff@example.com',
    'test',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-0000000000a6',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'brand-onboarding-owner@example.com',
    'test',
    now(),
    now(),
    now(),
    '{}'::jsonb,
    '{}'::jsonb
  );

INSERT INTO public.merchants (
  id, user_id, email, business_name, slug, is_published,
  site_title, site_tagline, site_description, storefront_brand_settings
) VALUES
  (
    '9b9b9b9b-0000-4000-8000-000000000001',
    '9b9b9b9b-0000-4000-8000-0000000000a1',
    'brand-published@example.com',
    'Brand Published Store',
    'brand-settings-published-test',
    true,
    'Brand Published Title',
    'Fast nationwide delivery',
    'Authored store SEO description',
    '{"seo_title_separator":"—","condition_label_preset":"standard","assistant_name":"Amina","allow_agent_discovery":true}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-000000000002',
    '9b9b9b9b-0000-4000-8000-0000000000a2',
    'brand-unpublished@example.com',
    'Brand Unpublished Store',
    'brand-settings-unpublished-test',
    false,
    'Unpublished Draft Title',
    'Unpublished Draft Tagline',
    'Unpublished Draft Description',
    '{"assistant_name":"Secret Draft Helper","allow_agent_discovery":false}'::jsonb
  );

INSERT INTO public.staff_members (
  merchant_id, user_id, email, role, status, permissions
) VALUES
  (
    '9b9b9b9b-0000-4000-8000-000000000001',
    '9b9b9b9b-0000-4000-8000-0000000000a3',
    'brand-inventory-staff@example.com',
    'inventory',
    'active',
    '{"products":{"view":true},"settings":{"view":false,"edit":false}}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-000000000001',
    '9b9b9b9b-0000-4000-8000-0000000000a4',
    'brand-settings-staff@example.com',
    'admin',
    'active',
    '{"settings":{"view":true,"edit":true}}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-000000000001',
    '9b9b9b9b-0000-4000-8000-0000000000a5',
    'brand-view-staff@example.com',
    'manager',
    'active',
    '{"settings":{"view":true,"edit":false}}'::jsonb
  );

-- 2. Verify the CHECK constraint rejects unknown keys, oversized text, bad enums, and wrong types
-- even for service_role writes.
SET LOCAL ROLE service_role;
DO $constraint_tests$
BEGIN
  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"unknown_key":"bad"}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'expected unknown key to fail CHECK constraint';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = jsonb_build_object('assistant_name', repeat('a', 41))
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'expected oversized assistant_name to fail CHECK constraint';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"seo_title_separator":"/"}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'expected invalid seo_title_separator to fail CHECK constraint';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"allow_agent_discovery":"false"}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'expected non-boolean allow_agent_discovery to fail CHECK constraint';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $constraint_tests$;

-- 3. Switch to anon and verify direct column SELECT is denied and unpublished rows stay redacted.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.role', 'anon', true);

DO $anon_containment_tests$
DECLARE
  v_published jsonb;
  v_unpublished jsonb;
BEGIN
  IF has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'SELECT')
    OR has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'UPDATE') THEN
    RAISE EXCEPTION 'anon must not hold direct SELECT or UPDATE privilege on storefront_brand_settings';
  END IF;

  BEGIN
    PERFORM storefront_brand_settings FROM public.merchants LIMIT 1;
    RAISE EXCEPTION 'direct anon SELECT on storefront_brand_settings should have failed';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  SELECT merchant_data INTO v_published
    FROM public.resolve_storefront_public_snapshot_v2('brand-settings-published-test');
  IF v_published -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Amina' THEN
    RAISE EXCEPTION 'published snapshot missing expected storefront_brand_settings: %', v_published;
  END IF;
  IF v_published ->> 'business_name' IS DISTINCT FROM 'Brand Published Store'
    OR v_published ->> 'slug' IS DISTINCT FROM 'brand-settings-published-test'
    OR v_published ->> 'site_title' IS DISTINCT FROM 'Brand Published Title'
    OR v_published ->> 'site_tagline' IS DISTINCT FROM 'Fast nationwide delivery'
    OR (v_published ->> 'is_published')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'published snapshot regressed pre-existing merchant projections: %', v_published;
  END IF;

  SELECT merchant_data INTO v_unpublished
    FROM public.resolve_storefront_public_snapshot_v2('brand-settings-unpublished-test');
  IF v_unpublished IS NOT NULL AND (v_unpublished ? 'storefront_brand_settings') THEN
    RAISE EXCEPTION 'unpublished public snapshot must omit storefront_brand_settings: %', v_unpublished;
  END IF;
END $anon_containment_tests$;

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $cached_rpc_redaction_test$
DECLARE
  v_cached_published jsonb;
  v_cached_unpublished jsonb;
BEGIN
  SELECT merchant_data INTO v_cached_published
    FROM public.resolve_storefront_cached_merchant('brand-settings-published-test');
  IF v_cached_published IS NULL
    OR v_cached_published ->> 'business_name' IS DISTINCT FROM 'Brand Published Store'
    OR v_cached_published ->> 'slug' IS DISTINCT FROM 'brand-settings-published-test'
    OR v_cached_published ->> 'site_title' IS DISTINCT FROM 'Brand Published Title'
    OR v_cached_published -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Amina' THEN
    RAISE EXCEPTION 'published cached merchant RPC regressed expected projections: %', v_cached_published;
  END IF;

  SELECT merchant_data INTO v_cached_unpublished
    FROM public.resolve_storefront_cached_merchant('brand-settings-unpublished-test');
  IF v_cached_unpublished IS NULL
    OR v_cached_unpublished ->> 'business_name' IS DISTINCT FROM 'Brand Unpublished Store'
    OR pg_catalog.jsonb_typeof(v_cached_unpublished -> 'storefront_brand_settings') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'unpublished cached merchant RPC must preserve core projections and redact storefront_brand_settings to null: %', v_cached_unpublished;
  END IF;
END $cached_rpc_redaction_test$;

-- 4. Verify authenticated role under REAL production RLS + DB write guard:
--    - direct UPDATE of storefront_brand_settings is blocked by trigger (42501)
--    - owner A updates merchant A via guarded OCC RPC (update_merchant_identity_settings)
--    - stale OCC token is rejected (40001), invalid JSONB is rejected (check_violation)
--    - cross-tenant SELECT and RPC write against merchant B are denied
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a1', true);

DO $authenticated_rls_update_tests$
DECLARE
  v_updated jsonb;
  v_receipt jsonb;
  v_updated_at timestamptz;
  v_row_count integer;
BEGIN
  IF has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must not hold direct SELECT privilege on storefront_brand_settings (reads must flow through settings-gated RPCs)';
  END IF;

  -- Direct PostgREST-style SELECT of storefront_brand_settings must be rejected even for the owner.
  BEGIN
    PERFORM storefront_brand_settings
      FROM public.merchants
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'direct authenticated SELECT on storefront_brand_settings should have failed';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- Direct PostgREST-style UPDATE of storefront_brand_settings must be rejected even for the owner.
  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"assistant_name":"DirectBypass"}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'direct authenticated UPDATE on storefront_brand_settings should have failed';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'storefront_brand_settings_update_not_authorized' THEN
      RAISE;
    END IF;
  END;

  -- Even if an authenticated session sets the authorization GUC directly,
  -- direct UPDATE must still be rejected because current_user is authenticated.
  BEGIN
    PERFORM pg_catalog.set_config(
      'app.storefront_brand_settings_update_authorized',
      'true',
      true
    );
    UPDATE public.merchants
       SET storefront_brand_settings = '{"assistant_name":"GucSpoof"}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'direct authenticated UPDATE with spoofed GUC should have failed';
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM pg_catalog.set_config(
      'app.storefront_brand_settings_update_authorized',
      '',
      true
    );
    IF SQLERRM <> 'storefront_brand_settings_update_not_authorized' THEN
      RAISE;
    END IF;
  END;

  SELECT updated_at INTO v_updated_at
    FROM public.merchants
   WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';

  -- Stale OCC token must fail with serialization_failure (40001).
  BEGIN
    PERFORM public.update_merchant_identity_settings(
      '9b9b9b9b-0000-4000-8000-000000000001',
      '{"storefront_brand_settings":{"assistant_name":"Stale"}}'::jsonb,
      v_updated_at - interval '1 minute'
    );
    RAISE EXCEPTION 'stale OCC token should have failed';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    NULL;
  END;

  -- Unknown keys via guarded RPC must fail with named invalid_storefront_brand_settings (22023).
  BEGIN
    PERFORM public.update_merchant_identity_settings(
      '9b9b9b9b-0000-4000-8000-000000000001',
      '{"storefront_brand_settings":{"assistant_name":"Bola","secret_key":"nope"}}'::jsonb,
      v_updated_at
    );
    RAISE EXCEPTION 'unknown brand-settings key via RPC should have failed';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'invalid_storefront_brand_settings' THEN
      RAISE;
    END IF;
  END;

  -- Owner A updates merchant A through the guarded settings:edit + OCC RPC.
  -- Whitespace-padded strings must be trimmed and blank strings omitted on persist.
  v_receipt := public.update_merchant_identity_settings(
    '9b9b9b9b-0000-4000-8000-000000000001',
    '{"storefront_brand_settings":{"seo_title_separator":"-","assistant_name":"  Bola  ","chat_greeting":"   ","allow_agent_discovery":false}}'::jsonb,
    v_updated_at
  );

  v_updated_at := (v_receipt ->> 'updated_at')::timestamptz;
  IF v_receipt -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Bola'
    OR (v_receipt -> 'storefront_brand_settings' ? 'chat_greeting')
    OR (v_receipt -> 'storefront_brand_settings' ->> 'allow_agent_discovery')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'guarded RPC UPDATE did not normalize/persist storefront_brand_settings: %', v_receipt;
  END IF;

  -- Authorization GUC must be cleared immediately after the RPC (no same-tx leakage).
  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"assistant_name":"PostRpcLeak"}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'direct UPDATE after guarded RPC must still be blocked';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'storefront_brand_settings_update_not_authorized' THEN
      RAISE;
    END IF;
  END;

  -- Verify get_user_merchant_context() returns storefront_brand_settings + SEO fields for owner A.
  v_updated := public.get_user_merchant_context();
  IF v_updated -> 'merchant' -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Bola'
    OR v_updated -> 'merchant' ->> 'site_title' IS DISTINCT FROM 'Brand Published Title'
    OR v_updated -> 'merchant' ->> 'site_tagline' IS DISTINCT FROM 'Fast nationwide delivery'
    OR v_updated -> 'merchant' ->> 'site_description' IS DISTINCT FROM 'Authored store SEO description' THEN
    RAISE EXCEPTION 'get_user_merchant_context did not project settings fields for owner: %', v_updated;
  END IF;

  -- Cross-tenant SELECT attempt by owner A against merchant B must return 0 rows.
  SELECT count(*) INTO v_row_count
    FROM public.merchants
   WHERE id = '9b9b9b9b-0000-4000-8000-000000000002';
  IF v_row_count <> 0 THEN
    RAISE EXCEPTION 'cross-tenant SELECT on merchant B must be denied by RLS, returned % rows', v_row_count;
  END IF;

  -- Cross-tenant RPC write attempt by owner A against merchant B must fail (42501).
  BEGIN
    PERFORM public.update_merchant_identity_settings(
      '9b9b9b9b-0000-4000-8000-000000000002',
      '{"storefront_brand_settings":{"assistant_name":"Hijacked"}}'::jsonb,
      v_updated_at
    );
    RAISE EXCEPTION 'cross-tenant UPDATE on merchant B must be denied';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    PERFORM public.update_merchant_identity_settings(
      '9b9b9b9b-0000-4000-8000-000000000001',
      '{"storefront_brand_settings":{"unknown_key":"bad"}}'::jsonb,
      v_updated_at
    );
    RAISE EXCEPTION 'expected invalid guarded RPC UPDATE to fail validation';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'invalid_storefront_brand_settings' THEN
      RAISE;
    END IF;
  END;
END $authenticated_rls_update_tests$;

-- Verify products-only staff without settings permission:
--  1. receive NULL for storefront_brand_settings, site_title, site_tagline, site_description
--  2. cannot directly SELECT storefront_brand_settings via PostgREST (blocked by column privilege revocation)
--  3. cannot directly UPDATE storefront_brand_settings (blocked by trigger)
--  4. cannot UPDATE via update_merchant_identity_settings RPC (blocked by settings:edit check)
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a3', true);

DO $staff_settings_gating_test$
DECLARE
  v_staff_ctx jsonb;
  v_updated_at timestamptz;
  v_row_count integer;
BEGIN
  v_staff_ctx := public.get_user_merchant_context();
  IF v_staff_ctx IS NULL
    OR v_staff_ctx -> 'merchant' ->> 'business_name' IS DISTINCT FROM 'Brand Published Store'
    OR v_staff_ctx -> 'merchant' ->> 'slug' IS DISTINCT FROM 'brand-settings-published-test'
    OR pg_catalog.jsonb_typeof(v_staff_ctx -> 'merchant' -> 'storefront_brand_settings') IS DISTINCT FROM 'null'
    OR pg_catalog.jsonb_typeof(v_staff_ctx -> 'merchant' -> 'site_title') IS DISTINCT FROM 'null'
    OR pg_catalog.jsonb_typeof(v_staff_ctx -> 'merchant' -> 'site_tagline') IS DISTINCT FROM 'null'
    OR pg_catalog.jsonb_typeof(v_staff_ctx -> 'merchant' -> 'site_description') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'products-only staff without settings permission must preserve core projections while redacting brand/SEO settings: %', v_staff_ctx;
  END IF;

  BEGIN
    PERFORM storefront_brand_settings
      FROM public.merchants
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'products-only staff direct SELECT on storefront_brand_settings should have failed';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"allow_agent_discovery":true}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'products-only staff direct UPDATE on storefront_brand_settings modified % rows', v_row_count;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'storefront_brand_settings_update_not_authorized' THEN
      RAISE;
    END IF;
  END;

  v_updated_at := (v_staff_ctx -> 'merchant' ->> 'updated_at')::timestamptz;
  BEGIN
    PERFORM public.update_merchant_identity_settings(
      '9b9b9b9b-0000-4000-8000-000000000001',
      '{"storefront_brand_settings":{"allow_agent_discovery":true}}'::jsonb,
      v_updated_at
    );
    RAISE EXCEPTION 'products-only staff must be denied settings:edit RPC update';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $staff_settings_gating_test$;

-- Verify settings:view-only staff (manager) CAN read storefront brand/SEO
-- settings via get_user_merchant_context() (matching v_can_settings read parity)
-- while both direct UPDATE and guarded settings:edit RPC writes are denied.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a5', true);

DO $settings_view_only_staff_test$
DECLARE
  v_view_ctx jsonb;
  v_updated_at timestamptz;
  v_row_count integer;
BEGIN
  v_view_ctx := public.get_user_merchant_context();
  IF v_view_ctx IS NULL
    OR v_view_ctx -> 'merchant' -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Bola'
    OR v_view_ctx -> 'merchant' ->> 'site_title' IS DISTINCT FROM 'Brand Published Title'
    OR v_view_ctx -> 'merchant' ->> 'site_tagline' IS DISTINCT FROM 'Fast nationwide delivery'
    OR v_view_ctx -> 'merchant' ->> 'site_description' IS DISTINCT FROM 'Authored store SEO description' THEN
    RAISE EXCEPTION 'settings:view-only staff should read brand and SEO settings via v_can_settings: %', v_view_ctx;
  END IF;

  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"allow_agent_discovery":true}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'settings:view-only staff direct UPDATE modified % rows', v_row_count;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'storefront_brand_settings_update_not_authorized' THEN
      RAISE;
    END IF;
  END;

  v_updated_at := (v_view_ctx -> 'merchant' ->> 'updated_at')::timestamptz;
  BEGIN
    PERFORM public.update_merchant_identity_settings(
      '9b9b9b9b-0000-4000-8000-000000000001',
      '{"storefront_brand_settings":{"allow_agent_discovery":true}}'::jsonb,
      v_updated_at
    );
    RAISE EXCEPTION 'settings:view-only staff must be denied settings:edit RPC update';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $settings_view_only_staff_test$;

-- Verify settings:edit-authorized staff CAN update storefront_brand_settings via the guarded RPC.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a4', true);

DO $settings_authorized_staff_test$
DECLARE
  v_ctx jsonb;
  v_receipt jsonb;
BEGIN
  v_ctx := public.get_user_merchant_context();
  IF v_ctx -> 'merchant' ->> 'site_title' IS DISTINCT FROM 'Brand Published Title'
    OR v_ctx -> 'merchant' -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Bola' THEN
    RAISE EXCEPTION 'settings-authorized staff did not receive brand/SEO settings: %', v_ctx;
  END IF;

  v_receipt := public.update_merchant_identity_settings(
    '9b9b9b9b-0000-4000-8000-000000000001',
    '{"storefront_brand_settings":{"seo_title_separator":"-","assistant_name":"Bola","allow_agent_discovery":false,"zero_result_heading":"Try another model"}}'::jsonb,
    (v_ctx -> 'merchant' ->> 'updated_at')::timestamptz
  );
  IF v_receipt -> 'storefront_brand_settings' ->> 'zero_result_heading' IS DISTINCT FROM 'Try another model' THEN
    RAISE EXCEPTION 'settings-authorized staff RPC update did not persist: %', v_receipt;
  END IF;

  -- Sending JSON null for storefront_brand_settings through the guarded RPC
  -- must cleanly reset the column to '{}'::jsonb rather than failing CHECK/NOT NULL.
  v_receipt := public.update_merchant_identity_settings(
    '9b9b9b9b-0000-4000-8000-000000000001',
    '{"storefront_brand_settings":null}'::jsonb,
    (v_receipt ->> 'updated_at')::timestamptz
  );
  IF v_receipt -> 'storefront_brand_settings' IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'guarded RPC JSON null did not clear storefront_brand_settings to {}: %', v_receipt;
  END IF;
END $settings_authorized_staff_test$;

-- Verify authenticated INSERT posture on public.merchants:
-- 1. Non-owner staff cannot INSERT a merchant row owned by another user (RLS 42501).
-- 2. Onboarding owner (user_id = auth.uid()) cannot pre-populate non-empty
--    storefront_brand_settings on direct INSERT (42501 guard trigger), may
--    initialize their row with default '{}'::jsonb, and must use the guarded
--    OCC RPC to set storefront_brand_settings.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a3', true);

DO $authenticated_insert_rls_test$
BEGIN
  BEGIN
    INSERT INTO public.merchants (
      id, user_id, email, business_name, slug, is_published
    ) VALUES (
      '9b9b9b9b-0000-4000-8000-000000000009',
      '9b9b9b9b-0000-4000-8000-0000000000a1',
      'spoof-insert@example.com',
      'Spoof Insert Store',
      'brand-settings-spoof-insert',
      false
    );
    RAISE EXCEPTION 'non-owner authenticated INSERT into public.merchants should have been blocked by RLS';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $authenticated_insert_rls_test$;

RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a6', true);

DO $authenticated_owner_insert_check_test$
DECLARE
  v_owner_ctx jsonb;
  v_receipt jsonb;
BEGIN
  -- Direct authenticated INSERT attempting to pre-populate storefront_brand_settings
  -- must be blocked by guard_storefront_brand_settings_insert (42501).
  BEGIN
    INSERT INTO public.merchants (
      id, user_id, email, business_name, slug, is_published, storefront_brand_settings
    ) VALUES (
      '9b9b9b9b-0000-4000-8000-000000000010',
      '9b9b9b9b-0000-4000-8000-0000000000a6',
      'bypass-onboarding@example.com',
      'Bypass Onboarding Store',
      'brand-settings-bypass-onboarding',
      false,
      '{"allow_agent_discovery":false,"assistant_name":"DirectInsertBypass"}'::jsonb
    );
    RAISE EXCEPTION 'owner direct INSERT with non-empty storefront_brand_settings should fail guard trigger';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'storefront_brand_settings_insert_not_authorized' THEN
      RAISE;
    END IF;
  END;

  -- Normal onboarding INSERT with default empty '{}' succeeds.
  INSERT INTO public.merchants (
    id, user_id, email, business_name, slug, is_published
  ) VALUES (
    '9b9b9b9b-0000-4000-8000-000000000011',
    '9b9b9b9b-0000-4000-8000-0000000000a6',
    'valid-onboarding@example.com',
    'Valid Onboarding Store',
    'brand-settings-valid-onboarding',
    false
  );

  v_owner_ctx := public.get_user_merchant_context();
  IF v_owner_ctx -> 'merchant' -> 'storefront_brand_settings' IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'owner onboarding INSERT did not default storefront_brand_settings to {}: %', v_owner_ctx;
  END IF;

  -- First-set of storefront_brand_settings succeeds through the guarded OCC RPC.
  v_receipt := public.update_merchant_identity_settings(
    '9b9b9b9b-0000-4000-8000-000000000011',
    '{"storefront_brand_settings":{"allow_agent_discovery":false,"assistant_name":"Tunde"}}'::jsonb,
    (v_owner_ctx -> 'merchant' ->> 'updated_at')::timestamptz
  );
  IF v_receipt -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Tunde'
    OR (v_receipt -> 'storefront_brand_settings' ->> 'allow_agent_discovery')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'owner guarded RPC first-set did not persist storefront_brand_settings: %', v_receipt;
  END IF;
END $authenticated_owner_insert_check_test$;

RESET ROLE;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

DO $cross_tenant_and_schema_contracts$
DECLARE
  v_merchant_b jsonb;
  v_audit_event record;
  v_trigger_def text;
  v_context_def text;
  v_col text;
  v_expected_trigger_cols text[] := ARRAY[
    'slug', 'is_published', 'business_name', 'site_title', 'site_tagline',
    'site_description', 'business_type', 'logo_url', 'phone', 'email',
    'support_email', 'support_phone', 'social_media', 'brand_colors',
    'business_address', 'legal_entity_name', 'registered_address',
    'tax_identification_number', 'trust_profile', 'storefront_brand_settings',
    'payout_currency', 'template_id', 'plan_expires_at', 'plan_tier',
    'premium_features', 'country', 'hero_slides', 'mobile_hero_slides',
    'favicon_svg_url', 'favicon_png_32_url', 'favicon_png_192_url',
    'favicon_apple_touch_url', 'vat_registration_status', 'vat_rate',
    'feature_settings', 'published_config', 'pages', 'about_page', 'faq_items',
    'gmc_variants_enabled', 'paystack_subaccount_code'
  ];
BEGIN
  SELECT storefront_brand_settings INTO v_merchant_b
    FROM public.merchants
   WHERE id = '9b9b9b9b-0000-4000-8000-000000000002';
  IF v_merchant_b ->> 'assistant_name' IS DISTINCT FROM 'Secret Draft Helper' THEN
    RAISE EXCEPTION 'merchant B storefront_brand_settings was unexpectedly modified: %', v_merchant_b;
  END IF;

  -- Verify storefront_brand_settings mutations (including allow_agent_discovery toggles)
  -- emit canonical merchant.configuration.update audit events with presence-only
  -- payloads (never copying free-text merchant brand copy verbatim into audit logs).
  SELECT action, actor_user_id, changed_fields, before_values, after_values, metadata
    INTO v_audit_event
    FROM public.audit_events
   WHERE merchant_id = '9b9b9b9b-0000-4000-8000-000000000001'
     AND actor_user_id = '9b9b9b9b-0000-4000-8000-0000000000a1'::uuid
     AND action = 'merchant.configuration.update'
     AND metadata ->> 'category' = 'merchant_configuration'
   ORDER BY occurred_at DESC, id DESC
   LIMIT 1;
  IF v_audit_event.action IS DISTINCT FROM 'merchant.configuration.update'
    OR v_audit_event.actor_user_id IS DISTINCT FROM '9b9b9b9b-0000-4000-8000-0000000000a1'::uuid
    OR NOT ('storefront_brand_settings' = ANY (v_audit_event.changed_fields))
    OR v_audit_event.before_values -> 'storefront_brand_settings' IS DISTINCT FROM '{"present":true}'::jsonb
    OR v_audit_event.after_values -> 'storefront_brand_settings' IS DISTINCT FROM '{"present":true,"state":"rotated"}'::jsonb
    OR v_audit_event.before_values::text LIKE '%Amina%'
    OR v_audit_event.after_values::text LIKE '%Bola%' THEN
    RAISE EXCEPTION 'storefront_brand_settings toggle did not record expected presence-only merchant.configuration.update audit event: %', v_audit_event;
  END IF;

  -- Verify merchants RLS has no unrestricted USING (true) policy for anon/authenticated.
  IF EXISTS (
    SELECT 1
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'merchants'
       AND roles && ARRAY['anon'::name, 'authenticated'::name, 'public'::name]
       AND pg_catalog.btrim(COALESCE(qual, '')) = 'true'
  ) THEN
    RAISE EXCEPTION 'public.merchants must not define an unrestricted USING (true) policy for anon/authenticated';
  END IF;

  -- Verify cache invalidation trigger keeps every expected column plus storefront_brand_settings.
  SELECT pg_catalog.pg_get_triggerdef(t.oid) INTO v_trigger_def
    FROM pg_catalog.pg_trigger AS t
   WHERE t.tgrelid = 'public.merchants'::pg_catalog.regclass
     AND t.tgname = 'merchants_enqueue_cache_invalidation_on_update'
     AND NOT t.tgisinternal;
  IF v_trigger_def IS NULL THEN
    RAISE EXCEPTION 'merchants_enqueue_cache_invalidation_on_update trigger is missing';
  END IF;
  FOREACH v_col IN ARRAY v_expected_trigger_cols LOOP
    IF pg_catalog.strpos(v_trigger_def, v_col) = 0 THEN
      RAISE EXCEPTION 'merchants_enqueue_cache_invalidation_on_update missing column %', v_col;
    END IF;
  END LOOP;

  -- Verify service_role cannot directly execute the private implementation helper
  -- (must go through the statically bound SECURITY DEFINER wrapper).
  IF pg_catalog.has_function_privilege(
    'service_role',
    'private.update_merchant_identity_settings_impl(uuid,jsonb,timestamptz)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'service_role must not hold direct EXECUTE privilege on private.update_merchant_identity_settings_impl';
  END IF;

  -- Verify get_user_merchant_context projects each newly added column exactly once.
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_context_def
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'public.get_user_merchant_context()'::pg_catalog.regprocedure;
  FOREACH v_col IN ARRAY ARRAY[
    'm.storefront_brand_settings',
    'm.site_title',
    'm.site_tagline',
    'm.site_description'
  ] LOOP
    IF (pg_catalog.length(v_context_def) - pg_catalog.length(pg_catalog.replace(v_context_def, v_col, '')))
         / pg_catalog.length(v_col) <> 1 THEN
      RAISE EXCEPTION 'get_user_merchant_context expected exactly 1 occurrence of %', v_col;
    END IF;
  END LOOP;
END $cross_tenant_and_schema_contracts$;

ROLLBACK;
