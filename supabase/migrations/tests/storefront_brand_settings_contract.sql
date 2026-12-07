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
  );

INSERT INTO public.merchants (
  id, user_id, email, business_name, slug, is_published, storefront_brand_settings
) VALUES
  (
    '9b9b9b9b-0000-4000-8000-000000000001',
    '9b9b9b9b-0000-4000-8000-0000000000a1',
    'brand-published@example.com',
    'Brand Published Store',
    'brand-settings-published-test',
    true,
    '{"seo_title_separator":"—","condition_label_preset":"standard","assistant_name":"Amina","allow_agent_discovery":true}'::jsonb
  ),
  (
    '9b9b9b9b-0000-4000-8000-000000000002',
    '9b9b9b9b-0000-4000-8000-0000000000a2',
    'brand-unpublished@example.com',
    'Brand Unpublished Store',
    'brand-settings-unpublished-test',
    false,
    '{"assistant_name":"Secret Draft Helper","allow_agent_discovery":false}'::jsonb
  );

INSERT INTO public.staff_members (
  merchant_id, user_id, email, role, status, permissions
) VALUES (
  '9b9b9b9b-0000-4000-8000-000000000001',
  '9b9b9b9b-0000-4000-8000-0000000000a3',
  'brand-inventory-staff@example.com',
  'inventory',
  'active',
  '{"products":{"view":true},"settings":{"view":false,"edit":false}}'::jsonb
);

-- 2. Verify the CHECK constraint rejects unknown keys, oversized text, bad enums, and wrong types.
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
  v_cached_unpublished jsonb;
BEGIN
  SELECT merchant_data INTO v_cached_unpublished
    FROM public.resolve_storefront_cached_merchant('brand-settings-unpublished-test');
  IF v_cached_unpublished IS NULL
    OR pg_catalog.jsonb_typeof(v_cached_unpublished -> 'storefront_brand_settings') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'unpublished cached merchant RPC must redact storefront_brand_settings to null: %', v_cached_unpublished;
  END IF;
END $cached_rpc_redaction_test$;

-- 4. Verify authenticated role under REAL production RLS (no test-created policy):
--    - holds direct SELECT + UPDATE column privilege on storefront_brand_settings
--    - owner A can update own merchant A and CHECK constraint holds
--    - owner A cannot update another tenant's merchant B (0 rows affected)
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a1', true);

DO $authenticated_rls_update_tests$
DECLARE
  v_updated jsonb;
  v_row_count integer;
BEGIN
  IF NOT has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated must hold direct SELECT and UPDATE privilege on storefront_brand_settings';
  END IF;

  UPDATE public.merchants
     SET storefront_brand_settings = '{"seo_title_separator":"-","assistant_name":"Bola","allow_agent_discovery":false}'::jsonb
   WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
  GET DIAGNOSTICS v_row_count = ROW_COUNT;
  IF v_row_count <> 1 THEN
    RAISE EXCEPTION 'expected owner A to update 1 own merchant row under production RLS, got %', v_row_count;
  END IF;

  SELECT storefront_brand_settings INTO v_updated
    FROM public.merchants
   WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';

  IF v_updated ->> 'assistant_name' IS DISTINCT FROM 'Bola'
    OR (v_updated ->> 'allow_agent_discovery')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'authenticated UPDATE did not persist storefront_brand_settings: %', v_updated;
  END IF;

  -- Verify get_user_merchant_context() returns the updated storefront_brand_settings for owner A.
  v_updated := public.get_user_merchant_context();
  IF v_updated -> 'merchant' -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Bola' THEN
    RAISE EXCEPTION 'get_user_merchant_context did not project storefront_brand_settings: %', v_updated;
  END IF;

  -- Cross-tenant SELECT attempt by owner A against merchant B must return 0 rows.
  SELECT count(*) INTO v_row_count
    FROM public.merchants
   WHERE id = '9b9b9b9b-0000-4000-8000-000000000002';
  IF v_row_count <> 0 THEN
    RAISE EXCEPTION 'cross-tenant SELECT on merchant B must be denied by RLS, returned % rows', v_row_count;
  END IF;

  -- Cross-tenant write attempt by owner A against merchant B must affect 0 rows.
  UPDATE public.merchants
     SET storefront_brand_settings = '{"assistant_name":"Hijacked"}'::jsonb
   WHERE id = '9b9b9b9b-0000-4000-8000-000000000002';
  GET DIAGNOSTICS v_row_count = ROW_COUNT;
  IF v_row_count <> 0 THEN
    RAISE EXCEPTION 'cross-tenant UPDATE on merchant B must be denied by RLS, affected % rows', v_row_count;
  END IF;

  BEGIN
    UPDATE public.merchants
       SET storefront_brand_settings = '{"unknown_key":"bad"}'::jsonb
     WHERE id = '9b9b9b9b-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'expected invalid authenticated UPDATE to fail CHECK constraint';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $authenticated_rls_update_tests$;

-- Verify products-only staff without settings permission receive NULL for storefront_brand_settings.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '9b9b9b9b-0000-4000-8000-0000000000a3', true);

DO $staff_settings_gating_test$
DECLARE
  v_staff_ctx jsonb;
BEGIN
  v_staff_ctx := public.get_user_merchant_context();
  IF v_staff_ctx IS NULL
    OR pg_catalog.jsonb_typeof(v_staff_ctx -> 'merchant' -> 'storefront_brand_settings') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'products-only staff without settings permission must not receive storefront_brand_settings: %', v_staff_ctx;
  END IF;
END $staff_settings_gating_test$;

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
  -- emit canonical merchant.configuration.update audit events with before/after values.
  SELECT action, actor_user_id, changed_fields, before_values, after_values, metadata
    INTO v_audit_event
    FROM public.audit_events
   WHERE merchant_id = '9b9b9b9b-0000-4000-8000-000000000001'
     AND action = 'merchant.configuration.update'
     AND metadata ->> 'category' = 'merchant_configuration'
   ORDER BY occurred_at DESC, id DESC
   LIMIT 1;
  IF v_audit_event.action IS DISTINCT FROM 'merchant.configuration.update'
    OR v_audit_event.actor_user_id IS DISTINCT FROM '9b9b9b9b-0000-4000-8000-0000000000a1'::uuid
    OR NOT ('storefront_brand_settings' = ANY (v_audit_event.changed_fields))
    OR (v_audit_event.before_values -> 'storefront_brand_settings' ->> 'allow_agent_discovery')::boolean IS DISTINCT FROM true
    OR (v_audit_event.after_values -> 'storefront_brand_settings' ->> 'allow_agent_discovery')::boolean IS DISTINCT FROM false
    OR v_audit_event.after_values -> 'storefront_brand_settings' ->> 'assistant_name' IS DISTINCT FROM 'Bola' THEN
    RAISE EXCEPTION 'storefront_brand_settings toggle did not record expected merchant.configuration.update audit event: %', v_audit_event;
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
