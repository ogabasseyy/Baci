-- Multi-tenant `storefront_brand_settings` JSONB configuration on `public.merchants`:
-- strict DB CHECK constraint, `authenticated`-only column grant (public reads
-- flow via published-only snapshot RPCs), audit guard classification, profile
-- RPC `site_title`/`site_tagline` support, and cache invalidation trigger.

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

-- Direct column read/write for `authenticated` only; anon uses published snapshot RPCs.
GRANT SELECT (storefront_brand_settings), UPDATE (storefront_brand_settings)
  ON TABLE public.merchants TO authenticated;

-- Classify `storefront_brand_settings` in both fail-closed merchant audit guards.
DO $audit_guards$
DECLARE
  v_proc text; v_def text; v_is_secdef boolean;
  v_needle CONSTANT text := $n$'template_id', 'trust_profile',$n$;
  v_replacement CONSTANT text := $r$'template_id', 'trust_profile', 'storefront_brand_settings',$r$;
BEGIN
  FOREACH v_proc IN ARRAY ARRAY[
    'private.assert_merchant_identity_schema_classified_v2()',
    'private.audit_sensitive_merchant_configuration_change_v1()'
  ] LOOP
    SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef INTO v_def, v_is_secdef
      FROM pg_catalog.pg_proc AS p WHERE p.oid = v_proc::pg_catalog.regprocedure;
    IF v_is_secdef IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'merchant audit guard security mode drift in %', v_proc;
    END IF;
    IF pg_catalog.strpos(v_def, 'storefront_brand_settings') = 0 THEN
      IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_needle, '')))
           / pg_catalog.length(v_needle) <> 1 THEN
        RAISE EXCEPTION 'merchant audit guard anchor drift in %', v_proc;
      END IF;
      EXECUTE pg_catalog.replace(v_def, v_needle, v_replacement);
    END IF;
  END LOOP;
END $audit_guards$;

-- Project `storefront_brand_settings` in published snapshot RPCs & merchant context.
DO $projections$
DECLARE
  v_def text; v_is_secdef boolean; v_config text[];
  v_cached_needle CONSTANT text :=
    $n$'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,$n$;
  v_cached_replacement CONSTANT text :=
    $r$'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,
      'storefront_brand_settings', CASE WHEN COALESCE(m.is_published, false) THEN m.storefront_brand_settings ELSE NULL END,$r$;
  v_snapshot_needle CONSTANT text :=
    $n$'trust_profile', resolved.merchant_data->'trust_profile',$n$;
  v_snapshot_replacement CONSTANT text :=
    $r$'trust_profile', resolved.merchant_data->'trust_profile',
          'storefront_brand_settings', CASE WHEN pg_catalog.jsonb_typeof(resolved.merchant_data->'storefront_brand_settings') = 'object' THEN resolved.merchant_data->'storefront_brand_settings' ELSE '{}'::jsonb END,$r$;
  v_context_needle CONSTANT text := $n$m.trust_profile,$n$;
  v_context_replacement CONSTANT text :=
    $r$m.trust_profile,
      m.storefront_brand_settings,
      m.site_title,
      m.site_tagline,
      m.site_description,$r$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_def, v_is_secdef, v_config FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'public.resolve_storefront_cached_merchant(text)'::pg_catalog.regprocedure;
  IF v_is_secdef IS DISTINCT FROM true
    OR NOT (COALESCE(v_config, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""']) THEN
    RAISE EXCEPTION 'resolve_storefront_cached_merchant security contract drift';
  END IF;
  IF pg_catalog.strpos(v_def, 'storefront_brand_settings') = 0 THEN
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_cached_needle, '')))
         / pg_catalog.length(v_cached_needle) <> 1 THEN
      RAISE EXCEPTION 'resolve_storefront_cached_merchant anchor drift';
    END IF;
    EXECUTE pg_catalog.replace(v_def, v_cached_needle, v_cached_replacement);
  END IF;

  SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_def, v_is_secdef, v_config FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'public.resolve_storefront_public_snapshot_v2(text)'::pg_catalog.regprocedure;
  IF v_is_secdef IS DISTINCT FROM true
    OR NOT (COALESCE(v_config, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""']) THEN
    RAISE EXCEPTION 'resolve_storefront_public_snapshot_v2 security contract drift';
  END IF;
  IF pg_catalog.strpos(v_def, 'storefront_brand_settings') = 0 THEN
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_snapshot_needle, '')))
         / pg_catalog.length(v_snapshot_needle) <> 1
      OR pg_catalog.strpos(v_def, v_snapshot_needle) <= pg_catalog.strpos(v_def, 'WHEN resolved.is_published THEN')
      OR pg_catalog.strpos(v_def, v_snapshot_needle) >= pg_catalog.strpos(v_def, 'ELSE pg_catalog.jsonb_build_object') THEN
      RAISE EXCEPTION 'resolve_storefront_public_snapshot_v2 published-branch anchor drift';
    END IF;
    EXECUTE pg_catalog.replace(v_def, v_snapshot_needle, v_snapshot_replacement);
  END IF;

  SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_def, v_is_secdef, v_config FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'public.get_user_merchant_context()'::pg_catalog.regprocedure;
  IF v_is_secdef IS DISTINCT FROM true
    OR NOT (COALESCE(v_config, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""']) THEN
    RAISE EXCEPTION 'get_user_merchant_context security contract drift';
  END IF;
  IF pg_catalog.strpos(v_def, 'storefront_brand_settings') = 0 THEN
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_context_needle, '')))
         / pg_catalog.length(v_context_needle) <> 1 THEN
      RAISE EXCEPTION 'get_user_merchant_context anchor drift';
    END IF;
    EXECUTE pg_catalog.replace(v_def, v_context_needle, v_context_replacement);
  END IF;
END $projections$;

-- Extend the guarded storefront profile RPC for `site_title` (<= 60) & `site_tagline` (<= 90).
DO $identity_rpc$
DECLARE
  v_target pg_catalog.regprocedure := COALESCE(
    pg_catalog.to_regprocedure('builder_authorization.guarded_merchant_identity_settings(uuid,jsonb,timestamptz)'),
    pg_catalog.to_regprocedure('public.update_merchant_identity_settings(uuid,jsonb,timestamptz)')
  );
  v_def text; v_is_secdef boolean;
  v_keys_needle CONSTANT text := $n$'business_address', 'country', 'payout_currency', 'slug',
       'site_description'$n$;
  v_keys_replacement CONSTANT text := $r$'business_address', 'country', 'payout_currency', 'slug',
       'site_description', 'site_title', 'site_tagline'$r$;
  v_len_needle CONSTANT text := $n$  IF p_settings ? 'site_description'
    AND pg_catalog.length(pg_catalog.btrim(p_settings ->> 'site_description')) > 320 THEN
    RAISE EXCEPTION 'invalid_site_description' USING ERRCODE = '22023';
  END IF;$n$;
  v_len_replacement CONSTANT text := $r$  IF p_settings ? 'site_description'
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
  END IF;$r$;
  v_set_needle CONSTANT text := $n$         site_description = CASE
           WHEN p_settings ? 'site_description'
             THEN NULLIF(pg_catalog.btrim(p_settings ->> 'site_description'), '')
           ELSE m.site_description
         END,$n$;
  v_set_replacement CONSTANT text := $r$         site_description = CASE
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
         END,$r$;
  v_ret_needle CONSTANT text := $n$'site_description', m.site_description,$n$;
  v_ret_replacement CONSTANT text := $r$'site_description', m.site_description,
     'site_title', m.site_title,
     'site_tagline', m.site_tagline,$r$;
BEGIN
  IF v_target IS NULL THEN RAISE EXCEPTION 'merchant_identity_settings_missing'; END IF;
  SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef INTO v_def, v_is_secdef
    FROM pg_catalog.pg_proc AS p WHERE p.oid = v_target;
  IF v_is_secdef IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'merchant_identity_settings_security_mode_drift';
  END IF;
  IF pg_catalog.strpos(v_def, '''site_title''') = 0 THEN
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_keys_needle, '')))
         / pg_catalog.length(v_keys_needle) <> 2
       OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_len_needle, '')))
         / pg_catalog.length(v_len_needle) <> 1
       OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_set_needle, '')))
         / pg_catalog.length(v_set_needle) <> 1
       OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_ret_needle, '')))
         / pg_catalog.length(v_ret_needle) <> 1 THEN
      RAISE EXCEPTION 'merchant_identity_settings_seo_anchor_drift';
    END IF;
    v_def := pg_catalog.replace(v_def, v_keys_needle, v_keys_replacement);
    v_def := pg_catalog.replace(v_def, v_len_needle, v_len_replacement);
    v_def := pg_catalog.replace(v_def, v_set_needle, v_set_replacement);
    v_def := pg_catalog.replace(v_def, v_ret_needle, v_ret_replacement);
    EXECUTE v_def;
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

-- Post-apply verification: every patched function keeps SECURITY DEFINER,
-- pinned empty search_path, and the anon direct-table containment boundary.
DO $verify_contracts$
DECLARE
  v_proc text; v_def text; v_sec boolean; v_cfg text[];
  v_id pg_catalog.regprocedure := COALESCE(
    pg_catalog.to_regprocedure('builder_authorization.guarded_merchant_identity_settings(uuid,jsonb,timestamptz)'),
    pg_catalog.to_regprocedure('public.update_merchant_identity_settings(uuid,jsonb,timestamptz)')
  );
BEGIN
  IF pg_catalog.has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'SELECT')
    OR pg_catalog.has_column_privilege('anon', 'public.merchants', 'storefront_brand_settings', 'UPDATE') THEN
    RAISE EXCEPTION 'post-apply security contract failed: anon must not directly access storefront_brand_settings';
  END IF;
  IF NOT pg_catalog.has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'SELECT')
    OR NOT pg_catalog.has_column_privilege('authenticated', 'public.merchants', 'storefront_brand_settings', 'UPDATE') THEN
    RAISE EXCEPTION 'post-apply security contract failed: authenticated missing select/update on storefront_brand_settings';
  END IF;
  FOREACH v_proc IN ARRAY ARRAY[
    'private.assert_merchant_identity_schema_classified_v2()',
    'private.audit_sensitive_merchant_configuration_change_v1()',
    'public.resolve_storefront_cached_merchant(text)',
    'public.resolve_storefront_public_snapshot_v2(text)',
    'public.get_user_merchant_context()'
  ] LOOP
    SELECT pg_catalog.pg_get_functiondef(oid), prosecdef, proconfig INTO v_def, v_sec, v_cfg
      FROM pg_catalog.pg_proc WHERE oid = v_proc::pg_catalog.regprocedure;
    IF v_sec IS DISTINCT FROM true OR NOT (COALESCE(v_cfg, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""'])
      OR pg_catalog.strpos(v_def, 'storefront_brand_settings') = 0 THEN
      RAISE EXCEPTION 'post-apply security contract failed for %', v_proc;
    END IF;
  END LOOP;
  SELECT pg_catalog.pg_get_functiondef(oid), prosecdef, proconfig INTO v_def, v_sec, v_cfg
    FROM pg_catalog.pg_proc WHERE oid = v_id;
  IF v_sec IS DISTINCT FROM true OR NOT (COALESCE(v_cfg, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""'])
    OR pg_catalog.strpos(v_def, '''site_title''') = 0 OR pg_catalog.strpos(v_def, '''site_tagline''') = 0 THEN
    RAISE EXCEPTION 'post-apply security contract failed for identity settings RPC';
  END IF;
END $verify_contracts$;

NOTIFY pgrst, 'reload schema';

COMMIT;
