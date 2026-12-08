-- Multi-tenant `storefront_brand_settings` JSONB configuration on `public.merchants`:
-- strict DB CHECK constraint, `authenticated`-only column grant (public reads flow
-- through published-only snapshot RPCs), explicit `CREATE OR REPLACE FUNCTION`
-- updates for audit guards, storefront snapshot RPCs, merchant context RPC,
-- guarded identity settings RPC (`site_title`/`site_tagline`), and cache trigger.

BEGIN;

ALTER TABLE public.merchants
  ADD COLUMN IF NOT EXISTS storefront_brand_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Enforce key allowlist, types, enum values, and trimmed length caps matching
-- `StorefrontBrandSettingsSchema` at the database layer.
DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.merchants'::pg_catalog.regclass
       AND conname = 'merchants_storefront_brand_settings_object'
  ) THEN
    ALTER TABLE public.merchants
      ADD CONSTRAINT merchants_storefront_brand_settings_object CHECK (
        pg_catalog.jsonb_typeof(storefront_brand_settings) = 'object'
        AND (storefront_brand_settings - ARRAY[
          'seo_title_separator', 'condition_label_preset', 'assistant_name',
          'chat_greeting', 'chat_fallback_copy', 'zero_result_heading',
          'zero_result_body', 'negotiation_processing_copy',
          'negotiation_non_negotiable_copy', 'llms_summary', 'allow_agent_discovery'
        ]) = '{}'::jsonb
        AND (NOT (storefront_brand_settings ? 'seo_title_separator') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'seo_title_separator') = 'string'
          AND (storefront_brand_settings ->> 'seo_title_separator') IN ('|', '—', '-')))
        AND (NOT (storefront_brand_settings ? 'condition_label_preset') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'condition_label_preset') = 'string'
          AND (storefront_brand_settings ->> 'condition_label_preset') IN ('standard', 'nigerian_electronics')))
        AND (NOT (storefront_brand_settings ? 'allow_agent_discovery')
          OR pg_catalog.jsonb_typeof(storefront_brand_settings -> 'allow_agent_discovery') = 'boolean')
        AND (NOT (storefront_brand_settings ? 'assistant_name') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'assistant_name') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'assistant_name')) <= 40))
        AND (NOT (storefront_brand_settings ? 'chat_greeting') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'chat_greeting') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'chat_greeting')) <= 240))
        AND (NOT (storefront_brand_settings ? 'chat_fallback_copy') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'chat_fallback_copy') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'chat_fallback_copy')) <= 280))
        AND (NOT (storefront_brand_settings ? 'zero_result_heading') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'zero_result_heading') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'zero_result_heading')) <= 120))
        AND (NOT (storefront_brand_settings ? 'zero_result_body') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'zero_result_body') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'zero_result_body')) <= 280))
        AND (NOT (storefront_brand_settings ? 'negotiation_processing_copy') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'negotiation_processing_copy') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'negotiation_processing_copy')) <= 120))
        AND (NOT (storefront_brand_settings ? 'negotiation_non_negotiable_copy') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'negotiation_non_negotiable_copy') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'negotiation_non_negotiable_copy')) <= 240))
        AND (NOT (storefront_brand_settings ? 'llms_summary') OR (
          pg_catalog.jsonb_typeof(storefront_brand_settings -> 'llms_summary') = 'string'
          AND pg_catalog.length(pg_catalog.btrim(storefront_brand_settings ->> 'llms_summary')) <= 400)));
  END IF;
END $constraint$;

-- Direct column SELECT on `storefront_brand_settings` is revoked from PUBLIC,
-- `anon`, and `authenticated` so all reads flow strictly through SECURITY
-- DEFINER RPCs: published-only snapshot RPCs for storefronts, and
-- `public.get_user_merchant_context()` (`v_is_owner OR v_can_settings`) for
-- dashboard users (preventing products-only/inventory staff from bypassing
-- settings-view redaction via direct PostgREST SELECT).
-- Table-level UPDATE on `public.merchants` remains managed by
-- `20260722150000_s1_merchants_authenticated_containment.sql` for non-sensitive
-- merchant fields, so `private.guard_storefront_brand_settings_update()`
-- enforces the write boundary on `storefront_brand_settings` across BOTH
-- `BEFORE INSERT` and `BEFORE UPDATE`:
--   * Direct `authenticated`/`anon` INSERTs may only leave the column empty
--     (`'{}'::jsonb`, preserving merchant onboarding) and cannot pre-populate
--     non-empty brand settings (42501); `service_role`/superuser seeds remain
--     allowed.
--   * Direct `authenticated` UPDATEs always fail (42501), and only
--     `service_role` or the `postgres`-owned guarded `settings:edit` + OCC RPC
--     (with per-statement GUC cleared immediately after UPDATE and on
--     exception) can modify the column.
REVOKE SELECT (storefront_brand_settings)
  ON TABLE public.merchants FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.guard_storefront_brand_settings_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.storefront_brand_settings, '{}'::jsonb) = '{}'::jsonb THEN
      RETURN NEW;
    END IF;

    IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'storefront_brand_settings_insert_not_authorized'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.storefront_brand_settings IS NOT DISTINCT FROM OLD.storefront_brand_settings THEN
    RETURN NEW;
  END IF;

  IF current_user = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF current_user = 'postgres'
    AND pg_catalog.current_setting(
      'app.storefront_brand_settings_update_authorized',
      true
    ) = 'true'
    AND (
      COALESCE((SELECT auth.jwt()) ->> 'role', '') = 'service_role'
      OR public.check_staff_permission(
        (SELECT auth.uid()),
        NEW.id,
        'settings',
        'edit'
      )
    ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'storefront_brand_settings_update_not_authorized'
    USING ERRCODE = '42501';
END;
$$;

ALTER FUNCTION private.guard_storefront_brand_settings_update()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.guard_storefront_brand_settings_update()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS guard_storefront_brand_settings_insert ON public.merchants;
CREATE TRIGGER guard_storefront_brand_settings_insert
BEFORE INSERT
ON public.merchants
FOR EACH ROW
EXECUTE FUNCTION private.guard_storefront_brand_settings_update();

DROP TRIGGER IF EXISTS guard_storefront_brand_settings_update ON public.merchants;
CREATE TRIGGER guard_storefront_brand_settings_update
BEFORE UPDATE OF storefront_brand_settings
ON public.merchants
FOR EACH ROW
EXECUTE FUNCTION private.guard_storefront_brand_settings_update();

-- 1. Classify `storefront_brand_settings` in `private.assert_merchant_identity_schema_classified_v2()`.
CREATE OR REPLACE FUNCTION private.assert_merchant_identity_schema_classified_v2()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_exact_fields text[] := ARRAY[
    'business_name', 'country', 'email_logo_url', 'email_sender_name',
    'favicon_apple_touch_url', 'favicon_png_192_url', 'favicon_png_32_url',
    'favicon_svg_url', 'is_published', 'legal_entity_name', 'logo_url',
    'site_description', 'site_tagline', 'site_title', 'slug', 'social_media',
    'support_email', 'support_phone'
  ]::text[];
  v_presence_fields text[] := ARRAY[
    'business_address', 'email', 'lga_code', 'phone', 'registered_address',
    'state_code'
  ]::text[];
  v_delegated_fields text[] := ARRAY[
    'bank_account_name', 'bank_code', 'bank_name', 'email_domain',
    'email_domain_verified', 'endpoint_scheme_id', 'facebook_pixel_id',
    'feature_settings', 'firs_business_id', 'firs_service_id',
    'gmc_variants_enabled', 'google_analytics_id', 'is_platform_admin',
    'kyc_status', 'multi_currency_enabled', 'offline_conversions_enabled',
    'paystack_subaccount_code', 'payout_currency', 'plan_tier',
    'premium_features', 'snapchat_pixel_id', 'storefront_brand_settings',
    'stripe_customer_id',
    'stripe_subscription_id', 'tax_exempt', 'tiktok_pixel_id',
    'twitter_pixel_id', 'user_id', 'vat_rate', 'vat_registration_status'
  ]::text[];
  v_forbidden_fields text[] := ARRAY[
    'bank_account_number', 'bvn', 'cac_number', 'cac_rc_number', 'endpoint_id',
    'facebook_capi_access_token', 'facebook_capi_token', 'firs_certificate',
    'firs_email', 'firs_password_encrypted', 'firs_public_key',
    'ga4_api_secret', 'google_product_sheet_url', 'nin', 'rider_phone_number',
    'snapchat_capi_token', 'tax_identification_number', 'tiktok_access_token',
    'virtual_terminal_code'
  ]::text[];
  v_ignored_fields text[] := ARRAY[
    'about_page', 'brand_colors', 'business_type', 'created_at',
    'favicon_uploaded_at', 'faq_items', 'hero_image_ids',
    'hero_images_generated_at', 'hero_images_regeneration_count', 'hero_slides',
    'id', 'mobile_hero_slides', 'order_prefix', 'pages', 'plan_expires_at',
    'plan_started_at', 'published_at', 'published_config',
    'self_fulfillment_enabled', 'signup_source', 'template_id', 'trust_profile',
    'updated_at'
  ]::text[];
  v_classified_fields text[];
BEGIN
  v_classified_fields := v_exact_fields || v_presence_fields ||
    v_delegated_fields || v_forbidden_fields || v_ignored_fields;

  IF pg_catalog.cardinality(v_classified_fields) <> (
    SELECT pg_catalog.count(DISTINCT classified_field.name)
    FROM pg_catalog.unnest(v_classified_fields) AS classified_field(name)
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(v_classified_fields) AS classified_field(name)
    LEFT JOIN pg_catalog.pg_attribute AS attribute
      ON attribute.attrelid = 'public.merchants'::pg_catalog.regclass
      AND attribute.attname = classified_field.name
      AND attribute.attnum > 0
      AND NOT attribute.attisdropped
    WHERE attribute.attname IS NULL
  ) THEN
    RAISE EXCEPTION 'audit_merchant_identity_classification_invalid'
      USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = 'public.merchants'::pg_catalog.regclass
      AND attribute.attnum > 0
      AND NOT attribute.attisdropped
      AND attribute.attname <> ALL(v_classified_fields)
  ) THEN
    RAISE EXCEPTION 'audit_merchant_identity_unclassified_column'
      USING ERRCODE = '55000';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

ALTER FUNCTION private.assert_merchant_identity_schema_classified_v2()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.assert_merchant_identity_schema_classified_v2()
  FROM PUBLIC, anon, authenticated, service_role;

-- 2. Classify `storefront_brand_settings` in `private.audit_sensitive_merchant_configuration_change_v1()`.
CREATE OR REPLACE FUNCTION private.audit_sensitive_merchant_configuration_change_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- Task 2 owns public identity and operational fields. Task 4 owns exactly
  -- the remaining sensitive configuration subset; the closed union is checked
  -- on every governed mutation so new columns fail closed.
  v_task2_owned_fields text[] := ARRAY[
    'about_page', 'brand_colors', 'business_address', 'business_name',
    'business_type', 'country', 'created_at', 'email', 'email_logo_url',
    'email_sender_name', 'faq_items', 'favicon_apple_touch_url',
    'favicon_png_192_url', 'favicon_png_32_url', 'favicon_svg_url',
    'favicon_uploaded_at', 'hero_image_ids', 'hero_images_generated_at',
    'hero_images_regeneration_count', 'hero_slides', 'id', 'is_published',
    'legal_entity_name', 'lga_code', 'logo_url', 'mobile_hero_slides',
    'order_prefix', 'pages', 'phone', 'plan_expires_at', 'plan_started_at',
    'published_at', 'published_config', 'registered_address',
    'self_fulfillment_enabled', 'signup_source', 'site_description',
    'site_tagline', 'site_title', 'slug', 'social_media', 'state_code',
    'support_email', 'support_phone', 'template_id', 'trust_profile',
    'updated_at'
  ]::text[];
  v_exact_fields text[] := ARRAY[
    'email_domain_verified', 'gmc_variants_enabled', 'is_platform_admin',
    'kyc_status', 'multi_currency_enabled', 'offline_conversions_enabled',
    'payout_currency', 'plan_tier', 'tax_exempt',
    'vat_rate', 'vat_registration_status'
  ]::text[];
  v_presence_fields text[] := ARRAY[
    'bank_account_name', 'bank_account_number', 'bank_code', 'bank_name',
    'bvn', 'cac_number', 'cac_rc_number', 'email_domain', 'endpoint_id',
    'endpoint_scheme_id', 'facebook_capi_access_token', 'facebook_capi_token',
    'facebook_pixel_id', 'feature_settings', 'firs_business_id',
    'firs_certificate', 'firs_email', 'firs_password_encrypted',
    'firs_public_key', 'firs_service_id', 'ga4_api_secret',
    'google_analytics_id', 'google_product_sheet_url', 'nin',
    'paystack_subaccount_code', 'premium_features', 'rider_phone_number',
    'snapchat_capi_token', 'snapchat_pixel_id', 'storefront_brand_settings',
    'stripe_customer_id', 'stripe_subscription_id', 'tax_identification_number',
    'tiktok_access_token', 'tiktok_pixel_id', 'twitter_pixel_id', 'user_id',
    'virtual_terminal_code'
  ]::text[];
  v_classified_fields text[];
  v_old_exact_values jsonb := '{}'::jsonb;
  v_new_exact_values jsonb := '{}'::jsonb;
  v_old_presence_values jsonb := '{}'::jsonb;
  v_new_presence_values jsonb := '{}'::jsonb;
  v_before_values jsonb := '{}'::jsonb;
  v_after_values jsonb := '{}'::jsonb;
  v_changed_fields text[] := ARRAY[]::text[];
  v_presence_changed_fields text[] := ARRAY[]::text[];
  v_field text;
  v_old_present boolean;
  v_new_present boolean;
  v_merchant_id uuid;
  v_merchant_label text;
  v_action text;
  v_writer_capability uuid;
BEGIN
  v_classified_fields := v_task2_owned_fields || v_exact_fields ||
    v_presence_fields;
  IF pg_catalog.cardinality(v_classified_fields) <> (
    SELECT pg_catalog.count(DISTINCT classified_field.name)
    FROM pg_catalog.unnest(v_classified_fields) AS classified_field(name)
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(v_classified_fields) AS classified_field(name)
    LEFT JOIN pg_catalog.pg_attribute AS attribute
      ON attribute.attrelid = 'public.merchants'::pg_catalog.regclass
      AND attribute.attname = classified_field.name
      AND attribute.attnum > 0
      AND NOT attribute.attisdropped
    WHERE attribute.attname IS NULL
  ) THEN
    RAISE EXCEPTION 'audit_sensitive_merchant_configuration_classification_invalid'
      USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = 'public.merchants'::pg_catalog.regclass
      AND attribute.attnum > 0
      AND NOT attribute.attisdropped
      AND attribute.attname <> ALL(v_classified_fields)
  ) THEN
    RAISE EXCEPTION 'audit_sensitive_merchant_configuration_unclassified_column'
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_merchant_id := OLD.id;
    v_merchant_label := NULLIF(pg_catalog.btrim(OLD.business_name), '');
    v_action := 'merchant.configuration.delete';
  ELSIF TG_OP = 'INSERT' THEN
    v_merchant_id := NEW.id;
    v_merchant_label := NULLIF(pg_catalog.btrim(NEW.business_name), '');
    v_action := 'merchant.configuration.create';
  ELSE
    v_merchant_id := NEW.id;
    v_merchant_label := NULLIF(pg_catalog.btrim(NEW.business_name), '');
    v_action := 'merchant.configuration.update';
  END IF;
  IF v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'audit_sensitive_merchant_configuration_id_required'
      USING ERRCODE = '22023';
  END IF;
  IF v_merchant_label IS NOT NULL
    AND pg_catalog.char_length(v_merchant_label) > 160 THEN
    v_merchant_label := NULL;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    v_old_exact_values := pg_catalog.jsonb_build_object(
      'email_domain_verified', OLD.email_domain_verified,
      'gmc_variants_enabled', OLD.gmc_variants_enabled,
      'is_platform_admin', OLD.is_platform_admin,
      'kyc_status', OLD.kyc_status,
      'multi_currency_enabled', OLD.multi_currency_enabled,
      'offline_conversions_enabled', OLD.offline_conversions_enabled,
      'payout_currency', OLD.payout_currency,
      'plan_tier', OLD.plan_tier,
      'tax_exempt', OLD.tax_exempt, 'vat_rate', OLD.vat_rate,
      'vat_registration_status', OLD.vat_registration_status
    );
    v_old_presence_values := pg_catalog.jsonb_build_object(
      'bank_account_name', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.bank_account_name), '') IS NOT NULL),
      'bank_account_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.bank_account_number), '') IS NOT NULL),
      'bank_code', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.bank_code), '') IS NOT NULL),
      'bank_name', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.bank_name), '') IS NOT NULL),
      'bvn', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.bvn), '') IS NOT NULL),
      'cac_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.cac_number), '') IS NOT NULL),
      'cac_rc_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.cac_rc_number), '') IS NOT NULL),
      'email_domain', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.email_domain), '') IS NOT NULL),
      'endpoint_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.endpoint_id), '') IS NOT NULL),
      'endpoint_scheme_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.endpoint_scheme_id), '') IS NOT NULL),
      'facebook_capi_access_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.facebook_capi_access_token), '') IS NOT NULL),
      'facebook_capi_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.facebook_capi_token), '') IS NOT NULL),
      'facebook_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.facebook_pixel_id), '') IS NOT NULL),
      'feature_settings', pg_catalog.jsonb_build_object('present', OLD.feature_settings IS NOT NULL AND OLD.feature_settings NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)),
      'firs_business_id', pg_catalog.jsonb_build_object('present', OLD.firs_business_id IS NOT NULL),
      'firs_certificate', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.firs_certificate), '') IS NOT NULL),
      'firs_email', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.firs_email), '') IS NOT NULL),
      'firs_password_encrypted', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.firs_password_encrypted), '') IS NOT NULL),
      'firs_public_key', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.firs_public_key), '') IS NOT NULL),
      'firs_service_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.firs_service_id), '') IS NOT NULL),
      'ga4_api_secret', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.ga4_api_secret), '') IS NOT NULL),
      'google_analytics_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.google_analytics_id), '') IS NOT NULL),
      'google_product_sheet_url', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.google_product_sheet_url), '') IS NOT NULL),
      'nin', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.nin), '') IS NOT NULL),
      'paystack_subaccount_code', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.paystack_subaccount_code), '') IS NOT NULL),
      'premium_features', pg_catalog.jsonb_build_object('present', OLD.premium_features IS NOT NULL AND OLD.premium_features NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)),
      'rider_phone_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.rider_phone_number), '') IS NOT NULL),
      'snapchat_capi_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.snapchat_capi_token), '') IS NOT NULL),
      'snapchat_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.snapchat_pixel_id), '') IS NOT NULL),
      'storefront_brand_settings', pg_catalog.jsonb_build_object('present', OLD.storefront_brand_settings IS NOT NULL AND OLD.storefront_brand_settings NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)),
      'stripe_customer_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.stripe_customer_id), '') IS NOT NULL),
      'stripe_subscription_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.stripe_subscription_id), '') IS NOT NULL),
      'tax_identification_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.tax_identification_number), '') IS NOT NULL),
      'tiktok_access_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.tiktok_access_token), '') IS NOT NULL),
      'tiktok_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.tiktok_pixel_id), '') IS NOT NULL),
      'twitter_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.twitter_pixel_id), '') IS NOT NULL),
      'user_id', pg_catalog.jsonb_build_object('present', OLD.user_id IS NOT NULL),
      'virtual_terminal_code', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(OLD.virtual_terminal_code), '') IS NOT NULL)
    );
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_new_exact_values := pg_catalog.jsonb_build_object(
      'email_domain_verified', NEW.email_domain_verified,
      'gmc_variants_enabled', NEW.gmc_variants_enabled,
      'is_platform_admin', NEW.is_platform_admin,
      'kyc_status', NEW.kyc_status,
      'multi_currency_enabled', NEW.multi_currency_enabled,
      'offline_conversions_enabled', NEW.offline_conversions_enabled,
      'payout_currency', NEW.payout_currency,
      'plan_tier', NEW.plan_tier,
      'tax_exempt', NEW.tax_exempt, 'vat_rate', NEW.vat_rate,
      'vat_registration_status', NEW.vat_registration_status
    );
    v_new_presence_values := pg_catalog.jsonb_build_object(
      'bank_account_name', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.bank_account_name), '') IS NOT NULL),
      'bank_account_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.bank_account_number), '') IS NOT NULL),
      'bank_code', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.bank_code), '') IS NOT NULL),
      'bank_name', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.bank_name), '') IS NOT NULL),
      'bvn', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.bvn), '') IS NOT NULL),
      'cac_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.cac_number), '') IS NOT NULL),
      'cac_rc_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.cac_rc_number), '') IS NOT NULL),
      'email_domain', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.email_domain), '') IS NOT NULL),
      'endpoint_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.endpoint_id), '') IS NOT NULL),
      'endpoint_scheme_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.endpoint_scheme_id), '') IS NOT NULL),
      'facebook_capi_access_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.facebook_capi_access_token), '') IS NOT NULL),
      'facebook_capi_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.facebook_capi_token), '') IS NOT NULL),
      'facebook_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.facebook_pixel_id), '') IS NOT NULL),
      'feature_settings', pg_catalog.jsonb_build_object('present', NEW.feature_settings IS NOT NULL AND NEW.feature_settings NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)),
      'firs_business_id', pg_catalog.jsonb_build_object('present', NEW.firs_business_id IS NOT NULL),
      'firs_certificate', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.firs_certificate), '') IS NOT NULL),
      'firs_email', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.firs_email), '') IS NOT NULL),
      'firs_password_encrypted', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.firs_password_encrypted), '') IS NOT NULL),
      'firs_public_key', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.firs_public_key), '') IS NOT NULL),
      'firs_service_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.firs_service_id), '') IS NOT NULL),
      'ga4_api_secret', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.ga4_api_secret), '') IS NOT NULL),
      'google_analytics_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.google_analytics_id), '') IS NOT NULL),
      'google_product_sheet_url', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.google_product_sheet_url), '') IS NOT NULL),
      'nin', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.nin), '') IS NOT NULL),
      'paystack_subaccount_code', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.paystack_subaccount_code), '') IS NOT NULL),
      'premium_features', pg_catalog.jsonb_build_object('present', NEW.premium_features IS NOT NULL AND NEW.premium_features NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)),
      'rider_phone_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.rider_phone_number), '') IS NOT NULL),
      'snapchat_capi_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.snapchat_capi_token), '') IS NOT NULL),
      'snapchat_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.snapchat_pixel_id), '') IS NOT NULL),
      'storefront_brand_settings', pg_catalog.jsonb_build_object('present', NEW.storefront_brand_settings IS NOT NULL AND NEW.storefront_brand_settings NOT IN ('{}'::jsonb, '[]'::jsonb, 'null'::jsonb)),
      'stripe_customer_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.stripe_customer_id), '') IS NOT NULL),
      'stripe_subscription_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.stripe_subscription_id), '') IS NOT NULL),
      'tax_identification_number', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.tax_identification_number), '') IS NOT NULL),
      'tiktok_access_token', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.tiktok_access_token), '') IS NOT NULL),
      'tiktok_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.tiktok_pixel_id), '') IS NOT NULL),
      'twitter_pixel_id', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.twitter_pixel_id), '') IS NOT NULL),
      'user_id', pg_catalog.jsonb_build_object('present', NEW.user_id IS NOT NULL),
      'virtual_terminal_code', pg_catalog.jsonb_build_object('present', NULLIF(pg_catalog.btrim(NEW.virtual_terminal_code), '') IS NOT NULL)
    );
  END IF;

  FOREACH v_field IN ARRAY v_exact_fields LOOP
    IF TG_OP = 'INSERT' AND (v_new_exact_values -> v_field) IS DISTINCT FROM 'null'::jsonb THEN
      v_changed_fields := pg_catalog.array_append(v_changed_fields, v_field);
      v_after_values := v_after_values || pg_catalog.jsonb_build_object(v_field, v_new_exact_values -> v_field);
    ELSIF TG_OP = 'DELETE' AND (v_old_exact_values -> v_field) IS DISTINCT FROM 'null'::jsonb THEN
      v_changed_fields := pg_catalog.array_append(v_changed_fields, v_field);
      v_before_values := v_before_values || pg_catalog.jsonb_build_object(v_field, v_old_exact_values -> v_field);
    ELSIF TG_OP = 'UPDATE' AND (v_old_exact_values -> v_field) IS DISTINCT FROM (v_new_exact_values -> v_field) THEN
      v_changed_fields := pg_catalog.array_append(v_changed_fields, v_field);
      v_before_values := v_before_values || pg_catalog.jsonb_build_object(v_field, v_old_exact_values -> v_field);
      v_after_values := v_after_values || pg_catalog.jsonb_build_object(v_field, v_new_exact_values -> v_field);
    END IF;
  END LOOP;

  IF TG_OP = 'INSERT' THEN
    FOREACH v_field IN ARRAY v_presence_fields LOOP
      IF (v_new_presence_values -> v_field ->> 'present')::boolean THEN
        v_presence_changed_fields := pg_catalog.array_append(v_presence_changed_fields, v_field);
      END IF;
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOREACH v_field IN ARRAY v_presence_fields LOOP
      IF (v_old_presence_values -> v_field ->> 'present')::boolean THEN
        v_presence_changed_fields := pg_catalog.array_append(v_presence_changed_fields, v_field);
      END IF;
    END LOOP;
  ELSE
    v_presence_changed_fields := ARRAY_REMOVE(ARRAY[
      CASE WHEN OLD.bank_account_name IS DISTINCT FROM NEW.bank_account_name THEN 'bank_account_name' END,
      CASE WHEN OLD.bank_account_number IS DISTINCT FROM NEW.bank_account_number THEN 'bank_account_number' END,
      CASE WHEN OLD.bank_code IS DISTINCT FROM NEW.bank_code THEN 'bank_code' END,
      CASE WHEN OLD.bank_name IS DISTINCT FROM NEW.bank_name THEN 'bank_name' END,
      CASE WHEN OLD.bvn IS DISTINCT FROM NEW.bvn THEN 'bvn' END,
      CASE WHEN OLD.cac_number IS DISTINCT FROM NEW.cac_number THEN 'cac_number' END,
      CASE WHEN OLD.cac_rc_number IS DISTINCT FROM NEW.cac_rc_number THEN 'cac_rc_number' END,
      CASE WHEN OLD.email_domain IS DISTINCT FROM NEW.email_domain THEN 'email_domain' END,
      CASE WHEN OLD.endpoint_id IS DISTINCT FROM NEW.endpoint_id THEN 'endpoint_id' END,
      CASE WHEN OLD.endpoint_scheme_id IS DISTINCT FROM NEW.endpoint_scheme_id THEN 'endpoint_scheme_id' END,
      CASE WHEN OLD.facebook_capi_access_token IS DISTINCT FROM NEW.facebook_capi_access_token THEN 'facebook_capi_access_token' END,
      CASE WHEN OLD.facebook_capi_token IS DISTINCT FROM NEW.facebook_capi_token THEN 'facebook_capi_token' END,
      CASE WHEN OLD.facebook_pixel_id IS DISTINCT FROM NEW.facebook_pixel_id THEN 'facebook_pixel_id' END,
      CASE WHEN OLD.feature_settings IS DISTINCT FROM NEW.feature_settings THEN 'feature_settings' END,
      CASE WHEN OLD.firs_business_id IS DISTINCT FROM NEW.firs_business_id THEN 'firs_business_id' END,
      CASE WHEN OLD.firs_certificate IS DISTINCT FROM NEW.firs_certificate THEN 'firs_certificate' END,
      CASE WHEN OLD.firs_email IS DISTINCT FROM NEW.firs_email THEN 'firs_email' END,
      CASE WHEN OLD.firs_password_encrypted IS DISTINCT FROM NEW.firs_password_encrypted THEN 'firs_password_encrypted' END,
      CASE WHEN OLD.firs_public_key IS DISTINCT FROM NEW.firs_public_key THEN 'firs_public_key' END,
      CASE WHEN OLD.firs_service_id IS DISTINCT FROM NEW.firs_service_id THEN 'firs_service_id' END,
      CASE WHEN OLD.ga4_api_secret IS DISTINCT FROM NEW.ga4_api_secret THEN 'ga4_api_secret' END,
      CASE WHEN OLD.google_analytics_id IS DISTINCT FROM NEW.google_analytics_id THEN 'google_analytics_id' END,
      CASE WHEN OLD.google_product_sheet_url IS DISTINCT FROM NEW.google_product_sheet_url THEN 'google_product_sheet_url' END,
      CASE WHEN OLD.nin IS DISTINCT FROM NEW.nin THEN 'nin' END,
      CASE WHEN OLD.paystack_subaccount_code IS DISTINCT FROM NEW.paystack_subaccount_code THEN 'paystack_subaccount_code' END,
      CASE WHEN OLD.premium_features IS DISTINCT FROM NEW.premium_features THEN 'premium_features' END,
      CASE WHEN OLD.rider_phone_number IS DISTINCT FROM NEW.rider_phone_number THEN 'rider_phone_number' END,
      CASE WHEN OLD.snapchat_capi_token IS DISTINCT FROM NEW.snapchat_capi_token THEN 'snapchat_capi_token' END,
      CASE WHEN OLD.snapchat_pixel_id IS DISTINCT FROM NEW.snapchat_pixel_id THEN 'snapchat_pixel_id' END,
      CASE WHEN OLD.storefront_brand_settings IS DISTINCT FROM NEW.storefront_brand_settings THEN 'storefront_brand_settings' END,
      CASE WHEN OLD.stripe_customer_id IS DISTINCT FROM NEW.stripe_customer_id THEN 'stripe_customer_id' END,
      CASE WHEN OLD.stripe_subscription_id IS DISTINCT FROM NEW.stripe_subscription_id THEN 'stripe_subscription_id' END,
      CASE WHEN OLD.tax_identification_number IS DISTINCT FROM NEW.tax_identification_number THEN 'tax_identification_number' END,
      CASE WHEN OLD.tiktok_access_token IS DISTINCT FROM NEW.tiktok_access_token THEN 'tiktok_access_token' END,
      CASE WHEN OLD.tiktok_pixel_id IS DISTINCT FROM NEW.tiktok_pixel_id THEN 'tiktok_pixel_id' END,
      CASE WHEN OLD.twitter_pixel_id IS DISTINCT FROM NEW.twitter_pixel_id THEN 'twitter_pixel_id' END,
      CASE WHEN OLD.user_id IS DISTINCT FROM NEW.user_id THEN 'user_id' END,
      CASE WHEN OLD.virtual_terminal_code IS DISTINCT FROM NEW.virtual_terminal_code THEN 'virtual_terminal_code' END
    ]::text[], NULL);
  END IF;

  FOREACH v_field IN ARRAY v_presence_changed_fields LOOP
    v_old_present := COALESCE((v_old_presence_values -> v_field ->> 'present')::boolean, false);
    v_new_present := COALESCE((v_new_presence_values -> v_field ->> 'present')::boolean, false);
    IF TG_OP = 'UPDATE' AND NOT v_old_present AND NOT v_new_present THEN
      CONTINUE;
    END IF;
    v_changed_fields := pg_catalog.array_append(v_changed_fields, v_field);
    IF TG_OP <> 'INSERT' THEN
      v_before_values := v_before_values || pg_catalog.jsonb_build_object(
        v_field, pg_catalog.jsonb_build_object('present', v_old_present)
      );
    END IF;
    IF TG_OP <> 'DELETE' THEN
      v_after_values := v_after_values || pg_catalog.jsonb_build_object(
        v_field,
        private.audit_sensitive_merchant_configuration_presence_state_v1(
          v_old_present, v_new_present
        )
      );
    END IF;
  END LOOP;

  IF pg_catalog.cardinality(v_changed_fields) = 0 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF pg_catalog.octet_length(v_before_values::text) > 16384
    OR pg_catalog.octet_length(v_after_values::text) > 16384 THEN
    RAISE EXCEPTION 'audit_sensitive_merchant_configuration_payload_too_large'
      USING ERRCODE = '54000';
  END IF;

  SELECT capability.capability INTO v_writer_capability
  FROM private.audit_event_writer_capabilities AS capability
  WHERE capability.capability_name = 'canonical_audit_event_writer_v1';
  IF v_writer_capability IS NULL THEN
    RAISE EXCEPTION 'audit_sensitive_merchant_configuration_writer_capability_unavailable'
      USING ERRCODE = '42501';
  END IF;
  PERFORM private.write_audit_event_v1(
    v_merchant_id, v_merchant_label, v_action, 'merchant'::text,
    v_merchant_id::text, v_changed_fields, NULLIF(v_before_values, '{}'::jsonb),
    NULLIF(v_after_values, '{}'::jsonb), NULL::uuid, NULL::uuid, 1::smallint,
    pg_catalog.jsonb_build_object(
      'category', 'merchant_configuration', 'operation', pg_catalog.lower(TG_OP)
    ), v_writer_capability
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

ALTER FUNCTION private.audit_sensitive_merchant_configuration_change_v1()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.audit_sensitive_merchant_configuration_change_v1()
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Project `storefront_brand_settings` (published-only) in `public.resolve_storefront_cached_merchant(text)`.
CREATE OR REPLACE FUNCTION public.resolve_storefront_cached_merchant(
  p_identifier text
)
RETURNS TABLE (
  merchant_data jsonb,
  custom_domain text,
  feature_settings jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_identifier text := lower(trim(p_identifier));
  v_active_domain_match_count bigint := 0;
BEGIN
  IF p_identifier IS NULL
    OR octet_length(p_identifier) > 254
    OR trim(p_identifier) = ''
  THEN
    RETURN;
  END IF;

  SELECT count(*)
  INTO v_active_domain_match_count
  FROM public.domains AS d
  WHERE lower(d.domain) = v_identifier
    AND d.status = 'active';

  IF v_active_domain_match_count > 1 THEN
    RAISE EXCEPTION 'ambiguous_active_storefront_domain'
      USING
        ERRCODE = 'P0001',
        DETAIL = format(
          'domain=%s active_match_count=%s',
          v_identifier,
          v_active_domain_match_count
        ),
        HINT = 'Resolve duplicate active domain rows before serving this storefront.';
  END IF;

  RETURN QUERY
  WITH normalized_input AS (
    SELECT v_identifier AS identifier
  ),
  slug_match AS (
    SELECT
      m.id,
      NULL::text AS matched_domain,
      0 AS match_rank
    FROM public.merchants AS m
    CROSS JOIN normalized_input AS input
    WHERE m.slug = input.identifier
    LIMIT 1
  ),
  matched_domain_candidates AS (
    SELECT
      d.domain,
      d.merchant_id,
      COALESCE(d.is_primary, false) AS is_primary,
      d.updated_at,
      d.created_at,
      d.id
    FROM public.domains AS d
    CROSS JOIN normalized_input AS input
    WHERE lower(d.domain) = input.identifier
      AND NOT EXISTS (
        SELECT 1
        FROM public.domain_provider_bindings AS b_del
        WHERE b_del.domain_id = d.id
          AND b_del.lifecycle_state IN ('deleting', 'deleting_reconciling')
      )
      AND (
        d.status = 'active'
        OR EXISTS (
          SELECT 1
          FROM public.domain_provider_bindings AS b
          WHERE b.domain_id = d.id
            AND b.lifecycle_state = 'verifying_routing'
            AND (b.in_flight_lease_until IS NULL OR b.in_flight_lease_until > now())
        )
      )
  ),
  domain_match AS (
    SELECT
      candidate.merchant_id AS id,
      candidate.domain::text AS matched_domain,
      1 AS match_rank
    FROM matched_domain_candidates AS candidate
    ORDER BY
      candidate.is_primary DESC,
      candidate.updated_at DESC NULLS LAST,
      candidate.created_at DESC NULLS LAST,
      candidate.id
    LIMIT 1
  ),
  selected_merchant AS (
    SELECT candidate.id, candidate.matched_domain, candidate.match_rank
    FROM (
      SELECT * FROM slug_match
      UNION ALL
      SELECT * FROM domain_match
    ) AS candidate
    ORDER BY candidate.match_rank, candidate.id
    LIMIT 1
  )
  SELECT
    jsonb_build_object(
      'id', m.id,
      'business_name', m.business_name,
      'site_title', m.site_title,
      'site_tagline', m.site_tagline,
      'site_description', m.site_description,
      'business_type', m.business_type,
      'logo_url', m.logo_url,
      'phone', CASE WHEN COALESCE(m.is_published, false) THEN m.phone ELSE '' END,
      'email', CASE WHEN COALESCE(m.is_published, false) THEN m.email ELSE '' END,
      'support_email', CASE WHEN COALESCE(m.is_published, false) THEN m.support_email ELSE '' END,
      'support_phone', CASE WHEN COALESCE(m.is_published, false) THEN m.support_phone ELSE '' END,
      'social_media', m.social_media,
      'brand_colors', m.brand_colors,
      'slug', m.slug,
      'business_address', CASE WHEN COALESCE(m.is_published, false) THEN m.business_address ELSE '' END,
      'legal_entity_name', CASE WHEN COALESCE(m.is_published, false) THEN m.legal_entity_name ELSE NULL END,
      'registered_address', CASE WHEN COALESCE(m.is_published, false) THEN m.registered_address ELSE NULL END,
      'tax_identification_number', CASE WHEN COALESCE(m.is_published, false) THEN m.tax_identification_number ELSE NULL END,
      'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,
      'storefront_brand_settings', CASE WHEN COALESCE(m.is_published, false) THEN m.storefront_brand_settings ELSE NULL END,
      'payout_currency', m.payout_currency,
      'paystack_subaccount_code', m.paystack_subaccount_code,
      'is_published', COALESCE(m.is_published, false),
      'template_id', m.template_id,
      'plan_expires_at', m.plan_expires_at,
      'plan_tier', m.plan_tier,
      'premium_features', m.premium_features,
      'country', m.country,
      'hero_slides', m.hero_slides,
      'mobile_hero_slides', m.mobile_hero_slides,
      'favicon_svg_url', m.favicon_svg_url,
      'favicon_png_32_url', m.favicon_png_32_url,
      'favicon_apple_touch_url', m.favicon_apple_touch_url,
      'vat_registration_status', m.vat_registration_status,
      'vat_rate', m.vat_rate,
      'published_config', m.published_config,
      'pages', m.pages,
      'about_page', m.about_page,
      'faq_items', m.faq_items,
      'updated_at', m.updated_at
    ) AS merchant_data,
    COALESCE(sm.matched_domain, primary_domain.domain)::text AS custom_domain,
    CASE
      WHEN fs.merchant_id IS NULL THEN NULL::jsonb
      -- jsonb_build_object caps at 100 arguments (50 pairs); the 61 public
      -- feature-settings fields are built in three sub-objects concatenated
      -- with || so no single call exceeds the limit. This mirrors the live
      -- production function definition exactly (verified via pg_get_functiondef).
      ELSE (
        jsonb_build_object(
          'about_page_enabled', fs.about_page_enabled,
          'agentic_checkout_enabled', fs.agentic_checkout_enabled,
          'auto_blog_enabled', fs.auto_blog_enabled,
          'blog_enabled', fs.blog_enabled,
          'blog_discover_image_validation_enabled', fs.blog_discover_image_validation_enabled,
          'checkout_collect_phone', fs.checkout_collect_phone,
          'checkout_require_account', fs.checkout_require_account,
          'checkout_show_order_notes', fs.checkout_show_order_notes,
          'contact_page_enabled', fs.contact_page_enabled,
          'credpal_enabled', fs.credpal_enabled,
          'credit_direct_enabled', fs.credit_direct_enabled,
          'credit_direct_max_amount', fs.credit_direct_max_amount,
          'credit_direct_min_amount', fs.credit_direct_min_amount,
          'custom_settings', fs.custom_settings,
          'discount_codes_enabled', fs.discount_codes_enabled,
          'faq_page_enabled', fs.faq_page_enabled,
          'chatgpt_pixel_id', fs.chatgpt_pixel_id, 'twitter_event_ids', fs.twitter_event_ids, 'facebook_pixel_id', fs.facebook_pixel_id,
          'free_shipping_threshold', fs.free_shipping_threshold,
          'google_analytics_id', fs.google_analytics_id,
          'google_place_id', fs.google_place_id,
          'google_reviews_enabled', fs.google_reviews_enabled,
          'guest_checkout_enabled', fs.guest_checkout_enabled,
          'juicyway_enabled', fs.juicyway_enabled,
          'klump_enabled', fs.klump_enabled
        )
        ||
        jsonb_build_object(
          'klump_max_amount', fs.klump_max_amount,
          'klump_min_amount', fs.klump_min_amount,
          'korapay_enabled', fs.korapay_enabled,
          'loyalty_enabled', fs.loyalty_enabled,
          'low_stock_threshold', fs.low_stock_threshold,
          'order_tracking_enabled', fs.order_tracking_enabled,
          'oxygen_enabled', fs.oxygen_enabled,
          'pay_on_delivery_enabled', fs.pay_on_delivery_enabled,
          'paystack_enabled', fs.paystack_enabled,
          'preferred_international_gateway', fs.preferred_international_gateway,
          'preferred_local_gateway', fs.preferred_local_gateway,
          'privacy_page_enabled', fs.privacy_page_enabled,
          'repairs_catalog_enabled', fs.repairs_catalog_enabled,
          'reviews_enabled', fs.reviews_enabled,
          'rewards_page_enabled', fs.rewards_page_enabled,
          'shipping_insurance_enabled', fs.shipping_insurance_enabled,
          'shipping_insurance_min_order_value', fs.shipping_insurance_min_order_value,
          'shipping_insurance_opt_in_default', fs.shipping_insurance_opt_in_default,
          'shipping_providers', fs.shipping_providers,
          'show_recent_purchases', fs.show_recent_purchases,
          'show_stock_levels', fs.show_stock_levels,
          'snapchat_pixel_id', fs.snapchat_pixel_id,
          'terms_page_enabled', fs.terms_page_enabled,
          'tiktok_pixel_id', fs.tiktok_pixel_id,
          'twitter_pixel_id', fs.twitter_pixel_id,
          'vtu_airtime_enabled', fs.vtu_airtime_enabled
        )
        ||
        jsonb_build_object(
          'vtu_checkout_addon_amounts', fs.vtu_checkout_addon_amounts,
          'vtu_checkout_addon_enabled', fs.vtu_checkout_addon_enabled,
          'vtu_data_enabled', fs.vtu_data_enabled,
          'vtu_electricity_enabled', fs.vtu_electricity_enabled,
          'vtu_enabled', fs.vtu_enabled,
          'vtu_loyalty_reward_enabled', fs.vtu_loyalty_reward_enabled,
          'vtu_tv_enabled', fs.vtu_tv_enabled,
          'wallet_order_auto_debit_enabled', fs.wallet_order_auto_debit_enabled,
          'wallet_paystack_dva_enabled', fs.wallet_paystack_dva_enabled,
          'customer_device_savings_enabled', fs.customer_device_savings_enabled,
          'customer_device_savings_auto_debit_enabled', fs.customer_device_savings_auto_debit_enabled,
          'customer_device_savings_break_fee_enabled', fs.customer_device_savings_break_fee_enabled,
          'wishlist_enabled', fs.wishlist_enabled
        )
      )
    END AS feature_settings
  FROM selected_merchant AS sm
  JOIN public.merchants AS m ON m.id = sm.id
  LEFT JOIN LATERAL (
    SELECT d.domain
    FROM public.domains AS d
    WHERE d.merchant_id = m.id
      AND d.is_primary = true
      AND d.status = 'active'
    ORDER BY d.updated_at DESC NULLS LAST, d.created_at DESC NULLS LAST, d.id
    LIMIT 1
  ) AS primary_domain ON true
  LEFT JOIN public.merchant_feature_settings AS fs ON fs.merchant_id = m.id;
END;
$$;

ALTER FUNCTION public.resolve_storefront_cached_merchant(text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resolve_storefront_cached_merchant(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_cached_merchant(text)
  TO service_role;

-- 4. Project `storefront_brand_settings` (published branch only) in `public.resolve_storefront_public_snapshot_v2(text)`.
CREATE OR REPLACE FUNCTION public.resolve_storefront_public_snapshot_v2(
  p_identifier text
)
RETURNS TABLE (
  resolution_status text,
  merchant_data jsonb,
  custom_domain text,
  feature_settings jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
ROWS 1
AS $$
  WITH resolved AS MATERIALIZED (
    SELECT
      merchant_row.merchant_data,
      merchant_row.custom_domain,
      -- Preserve the broad resolver's NULL when the merchant has no
      -- merchant_feature_settings row. The storefront normalizer applies its
      -- public defaults only when feature_settings is null, so a non-null
      -- partial object here would silently skip defaults such as
      -- korapay_enabled and guest_checkout_enabled.
      CASE WHEN merchant_row.feature_settings IS NULL THEN NULL::jsonb
      ELSE (
        COALESCE(
          (
            SELECT pg_catalog.jsonb_object_agg(
              public_feature_setting.key,
              public_feature_setting.value
            )
            FROM pg_catalog.jsonb_each(
              merchant_row.feature_settings
            ) AS public_feature_setting(key, value)
            -- This second allowlist is intentional defense in depth. The
            -- service-role resolver is allowlisted today, but its future
            -- additions must not cross this anonymous wrapper automatically.
            WHERE public_feature_setting.key = ANY (ARRAY[
              'about_page_enabled',
              'agentic_checkout_enabled',
              'auto_blog_enabled',
              'blog_enabled',
              'blog_discover_image_validation_enabled',
              'checkout_collect_phone',
              'checkout_require_account',
              'checkout_show_order_notes',
              'contact_page_enabled',
              'credpal_enabled',
              'credit_direct_enabled',
              'credit_direct_max_amount',
              'credit_direct_min_amount',
              'discount_codes_enabled',
              'faq_page_enabled',
              'chatgpt_pixel_id', 'twitter_event_ids', 'facebook_pixel_id',
              'free_shipping_threshold',
              'google_analytics_id',
              'google_place_id',
              'google_reviews_enabled',
              'guest_checkout_enabled',
              'juicyway_enabled',
              'klump_enabled',
              'klump_max_amount',
              'klump_min_amount',
              'korapay_enabled',
              'loyalty_enabled',
              'low_stock_threshold',
              'order_tracking_enabled',
              'oxygen_enabled',
              'pay_on_delivery_enabled',
              'paystack_enabled',
              'preferred_international_gateway',
              'preferred_local_gateway',
              'privacy_page_enabled',
              'repairs_catalog_enabled',
              'reviews_enabled',
              'rewards_page_enabled',
              'shipping_insurance_enabled',
              'shipping_insurance_min_order_value',
              'shipping_insurance_opt_in_default',
              'shipping_providers',
              'show_recent_purchases',
              'show_stock_levels',
              'snapchat_pixel_id',
              'terms_page_enabled',
              'tiktok_pixel_id',
              'twitter_pixel_id',
              'vtu_airtime_enabled',
              'vtu_checkout_addon_amounts',
              'vtu_checkout_addon_enabled',
              'vtu_data_enabled',
              'vtu_electricity_enabled',
              'vtu_enabled',
              'vtu_loyalty_reward_enabled',
              'vtu_tv_enabled',
              'wallet_order_auto_debit_enabled',
              'wallet_paystack_dva_enabled',
              'customer_device_savings_enabled',
              'customer_device_savings_auto_debit_enabled',
              'customer_device_savings_break_fee_enabled',
              'wishlist_enabled'
            ]::text[])
          ),
          '{}'::jsonb
        )
        || pg_catalog.jsonb_build_object(
          'custom_settings',
          -- Keep this explicit key list synchronized with the app-layer
          -- pickPublicCustomSettings allowlist whenever a public key is added.
          pg_catalog.jsonb_strip_nulls(
            pg_catalog.jsonb_build_object(
              'google_merchant_id',
                merchant_row.feature_settings->'custom_settings'->'google_merchant_id',
              'google_store_widget_enabled',
                merchant_row.feature_settings->'custom_settings'->'google_store_widget_enabled',
              'paypal_enabled',
                merchant_row.feature_settings->'custom_settings'->'paypal_enabled',
              'paypal_mode',
                merchant_row.feature_settings->'custom_settings'->'paypal_mode'
            )
          )
        )
      ) END AS feature_settings,
      -- Derived public capability hints ride on the published merchant
      -- projection (not feature_settings) so they stay available when the
      -- merchant has no settings row. Raw payment/plan fields never cross
      -- the anonymous boundary.
      NULLIF(
        pg_catalog.btrim(
          merchant_row.merchant_data->>'paystack_subaccount_code'
        ),
        ''
      ) IS NOT NULL AS paystack_subaccount_configured,
      -- Mirrors hasPriceNegotiationEntitlement() in
      -- apps/web/src/lib/feature-flags.ts. plan_tier is NOT NULL, so an
      -- unrecognized value fails closed instead of matching a slug allowlist.
      COALESCE(
        merchant_row.merchant_data->>'plan_tier' IN (
          'pro',
          'business',
          'enterprise'
        ),
        false
      ) AS price_negotiation_enabled,
      COALESCE(
        (merchant_row.merchant_data->>'is_published')::boolean,
        false
      ) AS is_published
    FROM public.resolve_storefront_cached_merchant(
      pg_catalog.lower(pg_catalog.btrim(p_identifier))
    ) AS merchant_row
  ),
  public_projection AS MATERIALIZED (
    SELECT
      CASE
        WHEN resolved.is_published THEN pg_catalog.jsonb_build_object(
          'id', resolved.merchant_data->'id',
          'business_name', resolved.merchant_data->'business_name',
          'site_title', resolved.merchant_data->'site_title',
          'site_tagline', resolved.merchant_data->'site_tagline',
          'site_description', resolved.merchant_data->'site_description',
          'business_type', resolved.merchant_data->'business_type',
          'logo_url', resolved.merchant_data->'logo_url',
          'phone', resolved.merchant_data->'phone',
          'email', resolved.merchant_data->'email',
          'support_email', resolved.merchant_data->'support_email',
          'support_phone', resolved.merchant_data->'support_phone',
          'social_media', resolved.merchant_data->'social_media',
          'brand_colors', resolved.merchant_data->'brand_colors',
          'slug', resolved.merchant_data->'slug',
          'business_address', resolved.merchant_data->'business_address',
          'legal_entity_name', resolved.merchant_data->'legal_entity_name',
          'registered_address', resolved.merchant_data->'registered_address',
          'tax_identification_number',
            resolved.merchant_data->'tax_identification_number',
          'trust_profile', resolved.merchant_data->'trust_profile',
          'storefront_brand_settings', CASE WHEN pg_catalog.jsonb_typeof(resolved.merchant_data->'storefront_brand_settings') = 'object' THEN resolved.merchant_data->'storefront_brand_settings' ELSE '{}'::jsonb END,
          'payout_currency', resolved.merchant_data->'payout_currency',
          'is_published', resolved.merchant_data->'is_published',
          'template_id', resolved.merchant_data->'template_id',
          'country', resolved.merchant_data->'country',
          'hero_slides', resolved.merchant_data->'hero_slides',
          'mobile_hero_slides', resolved.merchant_data->'mobile_hero_slides',
          'favicon_svg_url', resolved.merchant_data->'favicon_svg_url',
          'favicon_png_32_url', resolved.merchant_data->'favicon_png_32_url',
          'favicon_apple_touch_url',
            resolved.merchant_data->'favicon_apple_touch_url',
          'vat_registration_status',
            resolved.merchant_data->'vat_registration_status',
          'vat_rate', resolved.merchant_data->'vat_rate',
          'published_config', resolved.merchant_data->'published_config',
          'pages', resolved.merchant_data->'pages',
          'about_page', resolved.merchant_data->'about_page',
          'faq_items', resolved.merchant_data->'faq_items',
          'updated_at', resolved.merchant_data->'updated_at',
          'paystack_subaccount_configured',
            resolved.paystack_subaccount_configured,
          'price_negotiation_enabled',
            resolved.price_negotiation_enabled,
          'growth_integrations_enabled', COALESCE(
            (
              pg_catalog.jsonb_typeof(resolved.merchant_data->'premium_features') = 'array'
              AND EXISTS (
                SELECT 1 FROM pg_catalog.jsonb_array_elements_text(
                  CASE WHEN pg_catalog.jsonb_typeof(resolved.merchant_data->'premium_features') = 'array'
                    THEN resolved.merchant_data->'premium_features' ELSE '[]'::jsonb END
                ) AS feature(value)
                WHERE pg_catalog.lower(pg_catalog.btrim(feature.value))
                  IN ('all_features', 'growth_integrations')
              )
            ) OR (
              resolved.merchant_data->>'plan_tier' IN ('pro', 'business', 'enterprise')
              AND resolved.merchant_data ? 'plan_expires_at'
              AND (
                resolved.merchant_data->>'plan_expires_at' IS NULL
                OR (resolved.merchant_data->>'plan_expires_at')::timestamptz > now()
              )
            ), false
          ),
          'shared_cart_enabled', COALESCE(
            pg_catalog.jsonb_typeof(resolved.merchant_data->'premium_features') = 'array'
            AND ((resolved.merchant_data->'premium_features') ? 'shared_cart' OR (resolved.merchant_data->'premium_features') ? 'edge_anonymous_cart'),
            false
          ),
          'shared_cart_accounts_enabled', COALESCE(
            pg_catalog.jsonb_typeof(resolved.merchant_data->'premium_features') = 'array'
            AND (resolved.merchant_data->'premium_features') ? 'shared_cart' AND (resolved.merchant_data->'premium_features') ? 'shared_cart_accounts',
            false
          ),
          'shared_cart_realtime_enabled', COALESCE(
            pg_catalog.jsonb_typeof(resolved.merchant_data->'premium_features') = 'array'
            AND (resolved.merchant_data->'premium_features') ? 'shared_cart' AND (resolved.merchant_data->'premium_features') ? 'shared_cart_realtime',
            false
          )
        )
        ELSE pg_catalog.jsonb_build_object(
          'id', resolved.merchant_data->'id',
          'business_name', resolved.merchant_data->'business_name',
          'slug', resolved.merchant_data->'slug',
          'is_published', false
        )
      END AS merchant_data,
      CASE WHEN resolved.is_published THEN resolved.custom_domain
        ELSE NULL::text
      END AS custom_domain,
      CASE WHEN resolved.is_published THEN resolved.feature_settings
        ELSE NULL::jsonb
      END AS feature_settings
    FROM resolved
  )
  SELECT
    'found'::text,
    public_projection.merchant_data,
    pg_catalog.lower(pg_catalog.btrim(public_projection.custom_domain)),
    public_projection.feature_settings
  FROM public_projection

  UNION ALL

  SELECT
    'not_found'::text,
    NULL::jsonb,
    NULL::text,
    NULL::jsonb
  WHERE NOT EXISTS (SELECT 1 FROM public_projection);
$$;

ALTER FUNCTION public.resolve_storefront_public_snapshot_v2(text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resolve_storefront_public_snapshot_v2(text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_public_snapshot_v2(text)
  TO anon, authenticated, service_role;

-- 5. Project `storefront_brand_settings`, `site_title`, `site_tagline`, `site_description` in `public.get_user_merchant_context()`.
CREATE OR REPLACE FUNCTION public.get_user_merchant_context()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_merchant_id uuid;
  v_is_owner boolean := false;
  v_is_staff boolean := false;
  v_staff_role public.staff_role;
  v_role_permissions jsonb := '{}'::jsonb;
  v_custom_permissions jsonb := '{}'::jsonb;
  v_permissions jsonb := '{}'::jsonb;
  v_can_settings boolean := false;
  v_can_products boolean := false;
  v_merchant_data jsonb;
  v_feature_settings jsonb;
  v_domain_data jsonb;
  v_staff_access jsonb;
BEGIN
  IF COALESCE((SELECT auth.role()), '') NOT IN ('authenticated', 'service_role')
    OR v_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT m.id
    INTO v_merchant_id
  FROM public.merchants AS m
  WHERE m.user_id = v_user_id
    AND (m.business_name IS NOT NULL OR m.slug IS NOT NULL)
  ORDER BY m.id ASC
  LIMIT 1;

  IF v_merchant_id IS NOT NULL THEN
    v_is_owner := true;
    v_permissions := '{"full_access":{"all":true}}'::jsonb;
  ELSE
    SELECT
      sm.merchant_id,
      sm.role,
      COALESCE(rp.permissions, '{}'::jsonb),
      COALESCE(sm.permissions, '{}'::jsonb)
      INTO
        v_merchant_id,
        v_staff_role,
        v_role_permissions,
        v_custom_permissions
    FROM public.staff_members AS sm
    LEFT JOIN public.role_permissions AS rp ON rp.role = sm.role
    WHERE sm.user_id = v_user_id
      AND sm.status = 'active'
    ORDER BY sm.id ASC
    LIMIT 1;

    IF v_merchant_id IS NOT NULL THEN
      v_is_staff := true;

      SELECT COALESCE(
        pg_catalog.jsonb_object_agg(
          permission_key,
          COALESCE(v_role_permissions -> permission_key, '{}'::jsonb)
            || COALESCE(v_custom_permissions -> permission_key, '{}'::jsonb)
        ),
        '{}'::jsonb
      )
      INTO v_permissions
      FROM (
        SELECT pg_catalog.jsonb_object_keys(v_role_permissions) AS permission_key
        UNION
        SELECT pg_catalog.jsonb_object_keys(v_custom_permissions) AS permission_key
      ) AS permission_keys;

      v_can_settings :=
        v_permissions @> '{"full_access":{"all":true}}'::jsonb
        OR v_permissions @> '{"*":{"*":true}}'::jsonb
        OR v_permissions @> '{"*":{"view":true}}'::jsonb
        OR v_permissions @> '{"*":{"edit":true}}'::jsonb
        OR v_permissions @> '{"settings":{"*":true}}'::jsonb
        OR v_permissions @> '{"settings":{"all":true}}'::jsonb
        OR v_permissions @> '{"settings":{"view":true}}'::jsonb
        OR v_permissions @> '{"settings":{"edit":true}}'::jsonb;

      v_can_products :=
        v_permissions @> '{"full_access":{"all":true}}'::jsonb
        OR v_permissions @> '{"*":{"*":true}}'::jsonb
        OR v_permissions @> '{"*":{"view":true}}'::jsonb
        OR v_permissions @> '{"*":{"edit":true}}'::jsonb
        OR v_permissions @> '{"products":{"*":true}}'::jsonb
        OR v_permissions @> '{"products":{"all":true}}'::jsonb
        OR v_permissions @> '{"products":{"view":true}}'::jsonb
        OR v_permissions @> '{"products":{"edit":true}}'::jsonb;
    END IF;
  END IF;

  IF v_merchant_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT pg_catalog.to_jsonb(projected)
    INTO v_merchant_data
  FROM (
    SELECT
      m.id,
      m.user_id,
      m.business_name,
      m.business_type,
      m.email,
      m.phone,
      m.logo_url,
      m.brand_colors,
      m.country,
      m.payout_currency,
      m.pages,
      CASE WHEN v_is_owner OR v_can_products
        THEN m.google_product_sheet_url END AS google_product_sheet_url,
      m.slug,
      m.published_config,
      m.favicon_svg_url,
      m.favicon_png_32_url,
      m.favicon_png_192_url,
      m.favicon_apple_touch_url,
      m.favicon_uploaded_at,
      m.social_media,
      m.support_email,
      m.support_phone,
      m.business_address,
      m.rider_phone_number,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.paystack_subaccount_code END AS paystack_subaccount_code,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.bank_account_number END AS bank_account_number,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.bank_account_name END AS bank_account_name,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.bank_code END AS bank_code,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.bank_name END AS bank_name,
      m.is_published,
      m.published_at,
      m.template_id,
      m.plan_tier,
      m.premium_features,
      m.hero_slides,
      m.mobile_hero_slides,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.legal_entity_name END AS legal_entity_name,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.registered_address END AS registered_address,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.tax_identification_number END AS tax_identification_number,
      m.trust_profile,
      -- Newly added to get_user_merchant_context() in this migration (absent from
      -- 20260714114000_expand_user_merchant_context_for_web_dashboard.sql); gated
      -- on v_is_owner OR v_can_settings so non-settings staff keep prior omitted/NULL
      -- behavior while settings viewers get read parity and writes stay settings:edit + OCC.
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.storefront_brand_settings END AS storefront_brand_settings,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.site_title END AS site_title,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.site_tagline END AS site_tagline,
      CASE WHEN v_is_owner OR v_can_settings
        THEN m.site_description END AS site_description,
      m.plan_started_at,
      m.plan_expires_at,
      CASE WHEN v_is_owner THEN m.stripe_customer_id END AS stripe_customer_id,
      CASE WHEN v_is_owner THEN m.stripe_subscription_id END AS stripe_subscription_id,
      m.offline_conversions_enabled,
      m.facebook_pixel_id,
      CASE WHEN v_is_owner THEN m.facebook_capi_token END AS facebook_capi_token,
      m.google_analytics_id,
      CASE WHEN v_is_owner THEN m.ga4_api_secret END AS ga4_api_secret,
      m.tiktok_pixel_id,
      CASE WHEN v_is_owner THEN m.tiktok_access_token END AS tiktok_access_token,
      m.snapchat_pixel_id,
      CASE WHEN v_is_owner THEN m.snapchat_capi_token END AS snapchat_capi_token,
      m.twitter_pixel_id,
      CASE WHEN v_is_owner THEN m.virtual_terminal_code END AS virtual_terminal_code,
      m.vat_registration_status,
      m.vat_rate,
      CASE WHEN v_is_owner THEN m.nin END AS nin,
      CASE WHEN v_is_owner THEN m.bvn END AS bvn,
      CASE WHEN v_is_owner OR v_can_settings THEN m.cac_rc_number END AS cac_rc_number,
      CASE WHEN v_is_owner OR v_can_settings THEN m.kyc_status END AS kyc_status,
      CASE WHEN v_is_owner OR v_can_settings THEN m.state_code END AS state_code,
      m.updated_at
    FROM public.merchants AS m
    WHERE m.id = v_merchant_id
  ) AS projected;

  SELECT (pg_catalog.to_jsonb(fs) - ARRAY['facebook_capi_token', 'tiktok_access_token', 'snapchat_capi_token', 'ga4_api_secret']::text[]) || pg_catalog.jsonb_build_object('facebook_capi_token_configured', NULLIF(pg_catalog.btrim(COALESCE(fs.facebook_capi_token, '')), '') IS NOT NULL, 'tiktok_access_token_configured', NULLIF(pg_catalog.btrim(COALESCE(fs.tiktok_access_token, '')), '') IS NOT NULL, 'snapchat_capi_token_configured', NULLIF(pg_catalog.btrim(COALESCE(fs.snapchat_capi_token, '')), '') IS NOT NULL, 'ga4_api_secret_configured', NULLIF(pg_catalog.btrim(COALESCE(fs.ga4_api_secret, '')), '') IS NOT NULL)
    INTO v_feature_settings
  FROM public.merchant_feature_settings AS fs
  WHERE fs.merchant_id = v_merchant_id
  LIMIT 1;

  v_merchant_data := v_merchant_data || pg_catalog.jsonb_build_object(
    'feature_settings',
    v_feature_settings
  );

  SELECT pg_catalog.to_jsonb(d)
    INTO v_domain_data
  FROM (
    SELECT id, domain, is_primary, status, domain_type
    FROM public.domains
    WHERE merchant_id = v_merchant_id
      AND is_primary = true
      AND status = 'active'
    LIMIT 1
  ) AS d;

  v_staff_access := pg_catalog.jsonb_build_object(
    'isStaff', v_is_staff,
    'isOwner', v_is_owner,
    'role', v_staff_role,
    'permissions', v_permissions
  );

  RETURN pg_catalog.jsonb_build_object(
    'merchant', v_merchant_data,
    'primaryDomain', COALESCE(v_domain_data, 'null'::jsonb),
    'staffAccess', v_staff_access
  );
END;
$$;

ALTER FUNCTION public.get_user_merchant_context()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_user_merchant_context()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_merchant_context()
  TO authenticated, service_role;

-- 6. Extend the guarded identity settings RPC for `site_title` (<= 60),
-- `site_tagline` (<= 90), and `storefront_brand_settings` (settings:edit + OCC).
-- The implementation lives in `private.update_merchant_identity_settings_impl`
-- (revoked from PUBLIC/anon/authenticated) and is bound via two explicit,
-- statically reviewable `CREATE OR REPLACE FUNCTION` branches (no dynamic
-- `EXECUTE` string concatenation): post-cutover
-- `builder_authorization.guarded_merchant_identity_settings` or pre-cutover
-- `public.update_merchant_identity_settings`, never touching the post-cutover
-- `public.update_merchant_identity_settings` SECURITY INVOKER wrapper.
CREATE OR REPLACE FUNCTION private.update_merchant_identity_settings_impl(
  p_merchant_id uuid,
  p_settings jsonb,
  p_expected_updated_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_actor_user_id uuid := (SELECT auth.uid());
  v_audit_user_id uuid;
  v_actor_role text := COALESCE((SELECT auth.jwt()) ->> 'role', 'unknown');
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
  v_headers jsonb;
  v_sensitive_change boolean;
  v_updated boolean := false;
  v_brand_settings jsonb := '{}'::jsonb;
  v_brand_key text;
  v_brand_val jsonb;
  v_brand_text text;
  v_brand_max integer;
BEGIN
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;

  IF p_settings IS NULL
    OR pg_catalog.jsonb_typeof(p_settings) <> 'object'
    OR p_settings = '{}'::jsonb THEN
    RAISE EXCEPTION 'invalid_settings_payload' USING ERRCODE = '22023';
  END IF;

  IF p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'merchant_settings_concurrency_token_required'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_object_keys(p_settings) AS setting_key(key)
     WHERE setting_key.key NOT IN (
       'business_name', 'phone', 'support_phone', 'support_email',
       'business_address', 'country', 'payout_currency', 'slug',
       'site_description', 'site_title', 'site_tagline',
       'storefront_brand_settings'
     )
  ) THEN
    RAISE EXCEPTION 'invalid_settings_key' USING ERRCODE = '22023';
  END IF;

  IF COALESCE((SELECT auth.jwt()) ->> 'role', '') <> 'service_role'
    AND NOT public.check_staff_permission(
      v_actor_user_id,
      p_merchant_id,
      'settings',
      'edit'
    ) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_catalog.jsonb_each(p_settings) AS setting(key, value)
     WHERE setting.key IN (
       'business_name', 'phone', 'support_phone', 'support_email',
       'business_address', 'country', 'payout_currency', 'slug',
       'site_description', 'site_title', 'site_tagline'
     )
       AND pg_catalog.jsonb_typeof(setting.value) NOT IN ('string', 'null')
  ) THEN
    RAISE EXCEPTION 'invalid_settings_value' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'storefront_brand_settings' THEN
    IF pg_catalog.jsonb_typeof(p_settings -> 'storefront_brand_settings') = 'null'
      OR (p_settings -> 'storefront_brand_settings') IS NULL THEN
      v_brand_settings := '{}'::jsonb;
    ELSIF pg_catalog.jsonb_typeof(p_settings -> 'storefront_brand_settings') <> 'object' THEN
      RAISE EXCEPTION 'invalid_storefront_brand_settings' USING ERRCODE = '22023';
    ELSE
      v_brand_settings := '{}'::jsonb;
      FOR v_brand_key, v_brand_val IN
        SELECT key, value
          FROM pg_catalog.jsonb_each(p_settings -> 'storefront_brand_settings')
      LOOP
        IF v_brand_key = 'seo_title_separator' THEN
          IF pg_catalog.jsonb_typeof(v_brand_val) <> 'string'
            OR (v_brand_val #>> '{}') NOT IN ('|', '—', '-') THEN
            RAISE EXCEPTION 'invalid_storefront_brand_settings' USING ERRCODE = '22023';
          END IF;
          v_brand_settings := v_brand_settings || pg_catalog.jsonb_build_object(v_brand_key, v_brand_val);
        ELSIF v_brand_key = 'condition_label_preset' THEN
          IF pg_catalog.jsonb_typeof(v_brand_val) <> 'string'
            OR (v_brand_val #>> '{}') NOT IN ('standard', 'nigerian_electronics') THEN
            RAISE EXCEPTION 'invalid_storefront_brand_settings' USING ERRCODE = '22023';
          END IF;
          v_brand_settings := v_brand_settings || pg_catalog.jsonb_build_object(v_brand_key, v_brand_val);
        ELSIF v_brand_key = 'allow_agent_discovery' THEN
          IF pg_catalog.jsonb_typeof(v_brand_val) <> 'boolean' THEN
            RAISE EXCEPTION 'invalid_storefront_brand_settings' USING ERRCODE = '22023';
          END IF;
          v_brand_settings := v_brand_settings || pg_catalog.jsonb_build_object(v_brand_key, v_brand_val);
        ELSIF v_brand_key IN (
          'assistant_name',
          'chat_greeting',
          'chat_fallback_copy',
          'zero_result_heading',
          'zero_result_body',
          'negotiation_processing_copy',
          'negotiation_non_negotiable_copy',
          'llms_summary'
        ) THEN
          IF pg_catalog.jsonb_typeof(v_brand_val) <> 'string' THEN
            RAISE EXCEPTION 'invalid_storefront_brand_settings' USING ERRCODE = '22023';
          END IF;
          v_brand_max := CASE v_brand_key
            WHEN 'assistant_name' THEN 40
            WHEN 'chat_greeting' THEN 240
            WHEN 'chat_fallback_copy' THEN 280
            WHEN 'zero_result_heading' THEN 120
            WHEN 'zero_result_body' THEN 280
            WHEN 'negotiation_processing_copy' THEN 120
            WHEN 'negotiation_non_negotiable_copy' THEN 240
            WHEN 'llms_summary' THEN 400
          END;
          v_brand_text := pg_catalog.btrim(v_brand_val #>> '{}');
          IF pg_catalog.length(v_brand_text) > v_brand_max THEN
            RAISE EXCEPTION 'invalid_storefront_brand_settings' USING ERRCODE = '22023';
          END IF;
          IF v_brand_text <> '' THEN
            v_brand_settings := v_brand_settings
              || pg_catalog.jsonb_build_object(v_brand_key, pg_catalog.to_jsonb(v_brand_text));
          END IF;
        ELSE
          RAISE EXCEPTION 'invalid_storefront_brand_settings' USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END IF;
  END IF;

  IF p_settings ? 'support_email'
    AND NULLIF(pg_catalog.btrim(p_settings ->> 'support_email'), '') IS NOT NULL
    AND (
      pg_catalog.length(pg_catalog.btrim(p_settings ->> 'support_email')) > 255
      OR pg_catalog.btrim(p_settings ->> 'support_email') !~
        '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    ) THEN
    RAISE EXCEPTION 'invalid_support_email' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM (VALUES ('phone'), ('support_phone')) AS phone_key(key)
     WHERE p_settings ? phone_key.key
       AND NULLIF(pg_catalog.btrim(p_settings ->> phone_key.key), '') IS NOT NULL
       AND (
         pg_catalog.length(pg_catalog.btrim(p_settings ->> phone_key.key)) > 32
         OR pg_catalog.btrim(p_settings ->> phone_key.key) !~ '^[+0-9() .-]{7,32}$'
       )
  ) THEN
    RAISE EXCEPTION 'invalid_support_phone' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'business_name'
    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'business_name')) > 255 THEN
    RAISE EXCEPTION 'invalid_business_name' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'business_address'
    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'business_address')) > 500 THEN
    RAISE EXCEPTION 'invalid_business_address' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'site_description'
    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'site_description')) > 320 THEN
    RAISE EXCEPTION 'invalid_site_description' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'site_title'
    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'site_title')) > 60 THEN
    RAISE EXCEPTION 'invalid_site_title' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'site_tagline'
    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'site_tagline')) > 90 THEN
    RAISE EXCEPTION 'invalid_site_tagline' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'country'
    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'country')) > 100 THEN
    RAISE EXCEPTION 'invalid_country' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'payout_currency'
    AND NULLIF(pg_catalog.btrim(p_settings ->> 'payout_currency'), '') IS NOT NULL
    AND pg_catalog.upper(pg_catalog.btrim(p_settings ->> 'payout_currency')) !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'invalid_payout_currency' USING ERRCODE = '22023';
  END IF;

  IF p_settings ? 'slug'
    AND NULLIF(pg_catalog.btrim(p_settings ->> 'slug'), '') IS NOT NULL
    AND pg_catalog.btrim(p_settings ->> 'slug') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'invalid_slug' USING ERRCODE = '22023';
  END IF;

  -- Couriers receive merchants.phone verbatim: refuse truncated numbers
  -- (20261031120000_require_complete_merchant_contact_phones.sql).
  IF EXISTS (
    SELECT 1
      FROM (VALUES ('phone'), ('support_phone')) AS phone_key(key)
     CROSS JOIN LATERAL (
       SELECT pg_catalog.regexp_replace(
                pg_catalog.btrim(p_settings ->> phone_key.key),
                '[() .-]', '', 'g'
              ) AS compact
     ) AS phone_value
     WHERE p_settings ? phone_key.key
       AND NULLIF(pg_catalog.btrim(p_settings ->> phone_key.key), '') IS NOT NULL
       AND NOT (
         phone_value.compact ~ '^([+]|00)?[0-9]+$'
         AND CASE
           WHEN phone_value.compact ~ '^([+]|00)234'
             THEN phone_value.compact ~ '^([+]|00)2340?[1-9][0-9]{9}$'
           WHEN phone_value.compact ~ '^([+]|00)'
             THEN phone_value.compact ~ '^([+]|00)[1-9][0-9]{7,14}$'
           ELSE phone_value.compact ~ '^[0-9]{7,15}$'
         END
         -- Booking treats the store phone as international only when it
         -- starts with + or 00 and reads anything else as Nigerian.
         AND (
           phone_key.key <> 'phone'
           OR pg_catalog.btrim(p_settings ->> phone_key.key) ~ '^[+]'
           OR phone_value.compact ~ '^00'
           OR pg_catalog.regexp_replace(phone_value.compact, '^[+]', '')
              ~ '^(0[1-9][0-9]{9}|2340?[1-9][0-9]{9}|(?!234)[1-9][0-9]{9})$'
         )
       )
  ) THEN
    RAISE EXCEPTION 'invalid_support_phone' USING ERRCODE = '22023';
  END IF;

  v_sensitive_change := p_settings ?| ARRAY[
    'support_email', 'phone', 'support_phone'
  ];

  IF v_sensitive_change THEN
    PERFORM public.require_recent_merchant_settings_auth();
  END IF;

  SELECT pg_catalog.jsonb_build_object(
           'support_email', m.support_email,
           'phone', m.phone,
           'support_phone', m.support_phone
         ),
         COALESCE(v_actor_user_id, m.user_id)
    INTO v_before, v_audit_user_id
    FROM public.merchants AS m
   WHERE m.id = p_merchant_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'merchant_not_found' USING ERRCODE = 'P0002';
  END IF;

  BEGIN
    IF v_sensitive_change THEN
      PERFORM pg_catalog.set_config(
        'app.merchant_sensitive_update_authorized',
        'true',
        true
      );
    END IF;

    IF p_settings ? 'storefront_brand_settings' THEN
      PERFORM pg_catalog.set_config(
        'app.storefront_brand_settings_update_authorized',
        'true',
        true
      );
    END IF;

    UPDATE public.merchants AS m
       SET business_name = CASE
             WHEN p_settings ? 'business_name'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'business_name'), '')
             ELSE m.business_name
           END,
           phone = CASE
             WHEN p_settings ? 'phone'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'phone'), '')
             ELSE m.phone
           END,
           support_phone = CASE
             WHEN p_settings ? 'support_phone'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'support_phone'), '')
             ELSE m.support_phone
           END,
           support_email = CASE
             WHEN p_settings ? 'support_email'
               THEN NULLIF(pg_catalog.lower(pg_catalog.btrim(p_settings ->> 'support_email')), '')
             ELSE m.support_email
           END,
           business_address = CASE
             WHEN p_settings ? 'business_address'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'business_address'), '')
             ELSE m.business_address
           END,
           country = CASE
             WHEN p_settings ? 'country'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'country'), '')
             ELSE m.country
           END,
           payout_currency = CASE
             WHEN p_settings ? 'payout_currency'
               THEN NULLIF(pg_catalog.upper(pg_catalog.btrim(p_settings ->> 'payout_currency')), '')
             ELSE m.payout_currency
           END,
           slug = CASE
             WHEN p_settings ? 'slug'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'slug'), '')
             ELSE m.slug
           END,
           site_description = CASE
             WHEN p_settings ? 'site_description'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'site_description'), '')
             ELSE m.site_description
           END,
           site_title = CASE
             WHEN p_settings ? 'site_title'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'site_title'), '')
             ELSE m.site_title
           END,
           site_tagline = CASE
             WHEN p_settings ? 'site_tagline'
               THEN NULLIF(pg_catalog.btrim(p_settings ->> 'site_tagline'), '')
             ELSE m.site_tagline
           END,
           storefront_brand_settings = CASE
             WHEN p_settings ? 'storefront_brand_settings'
               THEN v_brand_settings
             ELSE m.storefront_brand_settings
           END,
           updated_at = pg_catalog.now()
     WHERE m.id = p_merchant_id
       AND m.updated_at = p_expected_updated_at
     RETURNING pg_catalog.jsonb_build_object(
       'id', m.id,
       'business_name', m.business_name,
       'phone', m.phone,
       'support_phone', m.support_phone,
       'support_email', m.support_email,
       'business_address', m.business_address,
       'country', m.country,
       'payout_currency', m.payout_currency,
       'slug', m.slug,
       'site_description', m.site_description,
       'site_title', m.site_title,
       'site_tagline', m.site_tagline,
       'storefront_brand_settings', m.storefront_brand_settings,
       'updated_at', m.updated_at
     )
     INTO v_result;

    v_updated := FOUND;

    IF v_sensitive_change THEN
      PERFORM pg_catalog.set_config(
        'app.merchant_sensitive_update_authorized',
        '',
        true
      );
    END IF;

    IF p_settings ? 'storefront_brand_settings' THEN
      PERFORM pg_catalog.set_config(
        'app.storefront_brand_settings_update_authorized',
        '',
        true
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    IF v_sensitive_change THEN
      PERFORM pg_catalog.set_config(
        'app.merchant_sensitive_update_authorized',
        '',
        true
      );
    END IF;

    IF p_settings ? 'storefront_brand_settings' THEN
      PERFORM pg_catalog.set_config(
        'app.storefront_brand_settings_update_authorized',
        '',
        true
      );
    END IF;

    RAISE;
  END;

  IF NOT v_updated THEN
    IF EXISTS (SELECT 1 FROM public.merchants WHERE id = p_merchant_id) THEN
      RAISE EXCEPTION 'merchant_settings_conflict' USING ERRCODE = '40001';
    END IF;
    RAISE EXCEPTION 'merchant_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_sensitive_change THEN
    v_after := pg_catalog.jsonb_build_object(
      'support_email', v_result -> 'support_email',
      'phone', v_result -> 'phone',
      'support_phone', v_result -> 'support_phone'
    );

    BEGIN
      v_headers := COALESCE(
        NULLIF(pg_catalog.current_setting('request.headers', true), '')::jsonb,
        '{}'::jsonb
      );
    EXCEPTION
      WHEN invalid_text_representation THEN
        v_headers := '{}'::jsonb;
    END;

    INSERT INTO public.audit_logs (
      user_id, merchant_id, action, resource_type, resource_id,
      changes, ip_address, user_agent, status
    )
    VALUES (
      v_audit_user_id,
      p_merchant_id,
      'merchant_identity_settings_updated',
      'merchant',
      p_merchant_id::text,
      pg_catalog.jsonb_build_object(
        'before', v_before,
        'after', v_after,
        'actor', pg_catalog.jsonb_build_object(
          'role', v_actor_role,
          'user_id', v_actor_user_id
        )
      ),
      COALESCE(v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip'),
      v_headers ->> 'user-agent',
      'success'
    );
  END IF;

  RETURN v_result;
END;
$fn$;

ALTER FUNCTION private.update_merchant_identity_settings_impl(
  uuid, jsonb, timestamptz
) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.update_merchant_identity_settings_impl(
  uuid, jsonb, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;

DO $identity_rpc$
BEGIN
  IF pg_catalog.to_regprocedure(
    'builder_authorization.guarded_merchant_identity_settings(uuid,jsonb,timestamptz)'
  ) IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION builder_authorization.guarded_merchant_identity_settings(
      p_merchant_id uuid,
      p_settings jsonb,
      p_expected_updated_at timestamptz
    )
    RETURNS jsonb
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = ''
    AS $fn$
      SELECT private.update_merchant_identity_settings_impl(
        p_merchant_id,
        p_settings,
        p_expected_updated_at
      );
    $fn$;
  ELSIF pg_catalog.to_regprocedure(
    'public.update_merchant_identity_settings(uuid,jsonb,timestamptz)'
  ) IS NOT NULL THEN
    CREATE OR REPLACE FUNCTION public.update_merchant_identity_settings(
      p_merchant_id uuid,
      p_settings jsonb,
      p_expected_updated_at timestamptz
    )
    RETURNS jsonb
    LANGUAGE sql
    SECURITY DEFINER
    SET search_path = ''
    AS $fn$
      SELECT private.update_merchant_identity_settings_impl(
        p_merchant_id,
        p_settings,
        p_expected_updated_at
      );
    $fn$;
  ELSE
    RAISE EXCEPTION 'merchant_identity_settings_missing';
  END IF;
END $identity_rpc$;

DROP TRIGGER IF EXISTS merchants_enqueue_cache_invalidation_on_update ON public.merchants;
CREATE TRIGGER merchants_enqueue_cache_invalidation_on_update
AFTER UPDATE OF slug, is_published, business_name, site_title, site_tagline,
  site_description, business_type, logo_url, phone, email, support_email,
  support_phone, social_media, brand_colors, business_address,
  legal_entity_name, registered_address, tax_identification_number,
  trust_profile, storefront_brand_settings, payout_currency, template_id,
  plan_expires_at, plan_tier, premium_features, country, hero_slides,
  mobile_hero_slides, favicon_svg_url, favicon_png_32_url,
  favicon_png_192_url, favicon_apple_touch_url, vat_registration_status,
  vat_rate, feature_settings, published_config, pages, about_page, faq_items,
  gmc_variants_enabled, paystack_subaccount_code
ON public.merchants FOR EACH ROW
EXECUTE FUNCTION public.enqueue_storefront_cache_from_merchant();

-- Post-apply verification: every updated function keeps SECURITY DEFINER,
-- pinned empty search_path, and the anon direct-table containment boundary.
DO $verify_contracts$
DECLARE
  v_proc text;
  v_sec boolean;
  v_cfg text[];
  v_id pg_catalog.regprocedure := COALESCE(
    pg_catalog.to_regprocedure('builder_authorization.guarded_merchant_identity_settings(uuid,jsonb,timestamptz)'),
    pg_catalog.to_regprocedure('public.update_merchant_identity_settings(uuid,jsonb,timestamptz)')
  );
BEGIN
  IF pg_catalog.has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'SELECT')
    OR pg_catalog.has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'UPDATE')
    OR pg_catalog.has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'SELECT') THEN
    RAISE EXCEPTION 'post-apply security contract failed: direct anon/authenticated select on storefront_brand_settings must be revoked';
  END IF;
  -- Note on authenticated UPDATE privilege: `20260722150000_s1_merchants_authenticated_containment.sql`
  -- grants table-level `UPDATE ON TABLE public.merchants TO authenticated` for non-identity columns,
  -- which PostgreSQL does not allow a column-level `REVOKE UPDATE (col)` to supersede. Direct
  -- authenticated UPDATE denial on `storefront_brand_settings` is therefore enforced by the
  -- enabled `BEFORE UPDATE OF storefront_brand_settings` guard trigger verified below (matching
  -- `guard_merchant_sensitive_columns_update`) and proven live in `storefront_brand_settings_contract.sql`.
  IF pg_catalog.has_column_privilege(
      'authenticated',
      'public.merchants',
      'storefront_brand_settings',
      'UPDATE'
    )
    AND NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_trigger AS t
        JOIN pg_catalog.pg_attribute AS a
          ON a.attrelid = t.tgrelid
         AND a.attname = 'storefront_brand_settings'
         AND NOT a.attisdropped
       WHERE t.tgrelid = 'public.merchants'::pg_catalog.regclass
         AND t.tgname = 'guard_storefront_brand_settings_update'
         AND t.tgfoid = 'private.guard_storefront_brand_settings_update()'::pg_catalog.regprocedure
         AND t.tgenabled IN ('O', 'A')
         AND (t.tgtype & 1) <> 0
         AND (t.tgtype & 2) <> 0
         AND (t.tgtype & 16) <> 0
         AND (
           cardinality(t.tgattr::smallint[]) = 0
           OR a.attnum = ANY(t.tgattr::smallint[])
         )
         AND NOT t.tgisinternal
    ) THEN
    RAISE EXCEPTION 'post-apply security contract failed: authenticated UPDATE privilege on storefront_brand_settings requires enabled BEFORE UPDATE guard_storefront_brand_settings_update trigger';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger AS t
     WHERE t.tgrelid = 'public.merchants'::pg_catalog.regclass
       AND t.tgname = 'guard_storefront_brand_settings_insert'
       AND t.tgfoid = 'private.guard_storefront_brand_settings_update()'::pg_catalog.regprocedure
       AND t.tgenabled IN ('O', 'A')
       AND (t.tgtype & 1) <> 0
       AND (t.tgtype & 2) <> 0
       AND (t.tgtype & 4) <> 0
       AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'post-apply security contract failed: enabled BEFORE INSERT guard_storefront_brand_settings_insert trigger missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_trigger AS t
     WHERE t.tgrelid = 'public.merchants'::pg_catalog.regclass
       AND t.tgname = 'guard_storefront_brand_settings_update'
       AND t.tgfoid = 'private.guard_storefront_brand_settings_update()'::pg_catalog.regprocedure
       AND t.tgenabled IN ('O', 'A')
       AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'post-apply security contract failed: enabled guard_storefront_brand_settings_update trigger missing';
  END IF;
  IF pg_catalog.has_function_privilege(
      'anon',
      'private.update_merchant_identity_settings_impl(uuid,jsonb,timestamptz)',
      'EXECUTE'
    )
    OR pg_catalog.has_function_privilege(
      'authenticated',
      'private.update_merchant_identity_settings_impl(uuid,jsonb,timestamptz)',
      'EXECUTE'
    )
    OR pg_catalog.has_function_privilege(
      'service_role',
      'private.update_merchant_identity_settings_impl(uuid,jsonb,timestamptz)',
      'EXECUTE'
    ) THEN
    RAISE EXCEPTION 'post-apply security contract failed: private.update_merchant_identity_settings_impl must not be executable by anon/authenticated/service_role';
  END IF;
  SELECT proconfig INTO v_cfg
    FROM pg_catalog.pg_proc
   WHERE oid = 'private.guard_storefront_brand_settings_update()'::pg_catalog.regprocedure;
  IF NOT (COALESCE(v_cfg, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""']) THEN
    RAISE EXCEPTION 'post-apply security contract failed for private.guard_storefront_brand_settings_update()';
  END IF;
  FOREACH v_proc IN ARRAY ARRAY[
    'private.assert_merchant_identity_schema_classified_v2()',
    'private.audit_sensitive_merchant_configuration_change_v1()',
    'private.update_merchant_identity_settings_impl(uuid,jsonb,timestamptz)',
    'public.resolve_storefront_cached_merchant(text)',
    'public.resolve_storefront_public_snapshot_v2(text)',
    'public.get_user_merchant_context()'
  ] LOOP
    SELECT prosecdef, proconfig INTO v_sec, v_cfg
      FROM pg_catalog.pg_proc WHERE oid = v_proc::pg_catalog.regprocedure;
    IF v_sec IS DISTINCT FROM true
      OR NOT (COALESCE(v_cfg, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""']) THEN
      RAISE EXCEPTION 'post-apply security contract failed for %', v_proc;
    END IF;
  END LOOP;
  SELECT prosecdef, proconfig INTO v_sec, v_cfg
    FROM pg_catalog.pg_proc WHERE oid = v_id;
  IF v_sec IS DISTINCT FROM true
    OR NOT (COALESCE(v_cfg, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""']) THEN
    RAISE EXCEPTION 'post-apply security contract failed for identity settings RPC';
  END IF;
END $verify_contracts$;

NOTIFY pgrst, 'reload schema';

COMMIT;
