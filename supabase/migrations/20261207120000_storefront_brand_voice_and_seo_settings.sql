-- Add multi-tenant `storefront_brand_settings` JSONB configuration on
-- `public.merchants`, grant public/authenticated column read access, classify
-- the new column in both closed-world merchant audit guards, project it safely
-- through `resolve_storefront_cached_merchant`, `resolve_storefront_public_snapshot_v2`,
-- and `get_user_merchant_context`, extend the guarded storefront profile RPC
-- with `site_title` (<= 60) and `site_tagline` (<= 90), and include the new
-- column in storefront cache invalidation.

BEGIN;

ALTER TABLE public.merchants
  ADD COLUMN IF NOT EXISTS storefront_brand_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.merchants'::pg_catalog.regclass
       AND conname = 'merchants_storefront_brand_settings_object'
  ) THEN
    ALTER TABLE public.merchants
      ADD CONSTRAINT merchants_storefront_brand_settings_object
      CHECK (pg_catalog.jsonb_typeof(storefront_brand_settings) = 'object');
  END IF;
END
$constraint$;

-- SECURITY: `storefront_brand_settings` is intentionally public-read for
-- storefront display copy, SEO formatting, and public AI discovery flags only.
-- Future JSONB keys must remain strictly non-sensitive (never store secrets,
-- PII, API keys, or private tokens in this column).
GRANT SELECT (storefront_brand_settings) ON TABLE public.merchants
  TO anon, authenticated;

-- Classify `storefront_brand_settings` in both fail-closed merchant schema
-- guards (in-place patching per `20261031120000`, verified post-apply below).
DO $audit_guards$
DECLARE
  v_proc text;
  v_def text;
  v_is_secdef boolean;
  v_needle CONSTANT text := $n$'template_id', 'trust_profile',$n$;
  v_replacement CONSTANT text := $r$'template_id', 'trust_profile', 'storefront_brand_settings',$r$;
BEGIN
  FOREACH v_proc IN ARRAY ARRAY[
    'private.assert_merchant_identity_schema_classified_v2()',
    'private.audit_sensitive_merchant_configuration_change_v1()'
  ]
  LOOP
    SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef
      INTO v_def, v_is_secdef
      FROM pg_catalog.pg_proc AS p
     WHERE p.oid = v_proc::pg_catalog.regprocedure;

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
END
$audit_guards$;

-- Project `storefront_brand_settings` safely through the server cached-merchant
-- resolver, the anonymous public snapshot wrapper (published branch only,
-- preserving SECURITY DEFINER, pinned search_path, unpublished minimization,
-- and zero secret columns), and the caller-bound dashboard merchant context.
DO $projections$
DECLARE
  v_def text;
  v_is_secdef boolean;
  v_config text[];
  v_cached_needle CONSTANT text :=
    $n$'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,$n$;
  v_cached_replacement CONSTANT text :=
    $r$'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,
      'storefront_brand_settings', CASE WHEN COALESCE(m.is_published, false) THEN m.storefront_brand_settings ELSE NULL END,$r$;
  v_snapshot_needle CONSTANT text :=
    $n$'trust_profile', resolved.merchant_data->'trust_profile',$n$;
  v_snapshot_replacement CONSTANT text :=
    $r$'trust_profile', resolved.merchant_data->'trust_profile',
          'storefront_brand_settings', COALESCE(resolved.merchant_data->'storefront_brand_settings', '{}'::jsonb),$r$;
  v_context_needle CONSTANT text := $n$m.trust_profile,$n$;
  v_context_replacement CONSTANT text :=
    $r$m.trust_profile,
      m.storefront_brand_settings,
      m.site_title,
      m.site_tagline,
      m.site_description,$r$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_def, v_is_secdef, v_config
    FROM pg_catalog.pg_proc AS p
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
    INTO v_def, v_is_secdef, v_config
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid = 'public.resolve_storefront_public_snapshot_v2(text)'::pg_catalog.regprocedure;

  IF v_is_secdef IS DISTINCT FROM true
    OR NOT (COALESCE(v_config, ARRAY[]::text[]) && ARRAY['search_path=', 'search_path=""']) THEN
    RAISE EXCEPTION 'resolve_storefront_public_snapshot_v2 security contract drift';
  END IF;

  IF pg_catalog.strpos(v_def, 'storefront_brand_settings') = 0 THEN
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_snapshot_needle, '')))
         / pg_catalog.length(v_snapshot_needle) <> 1 THEN
      RAISE EXCEPTION 'resolve_storefront_public_snapshot_v2 anchor drift';
    END IF;
    EXECUTE pg_catalog.replace(v_def, v_snapshot_needle, v_snapshot_replacement);
  END IF;

  SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_def, v_is_secdef, v_config
    FROM pg_catalog.pg_proc AS p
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
    pg_catalog.to_regprocedure(
      'builder_authorization.guarded_merchant_identity_settings(uuid,jsonb,timestamptz)'
    ),
    pg_catalog.to_regprocedure(
      'public.update_merchant_identity_settings(uuid,jsonb,timestamptz)'
    )
  );
  v_def text;
  v_is_secdef boolean;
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
  IF v_target IS NULL THEN
    RAISE EXCEPTION 'merchant_identity_settings_missing';
  END IF;

  SELECT pg_catalog.pg_get_functiondef(p.oid), p.prosecdef
    INTO v_def, v_is_secdef
    FROM pg_catalog.pg_proc AS p
   WHERE p.oid = v_target;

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
END
$identity_rpc$;

DROP TRIGGER IF EXISTS merchants_enqueue_cache_invalidation_on_update
  ON public.merchants;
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
-- pinned empty search_path, and the expected brand/SEO contract.
DO $verify_contracts$
DECLARE
  v_proc text; v_def text; v_sec boolean; v_cfg text[];
  v_id pg_catalog.regprocedure := COALESCE(
    pg_catalog.to_regprocedure('builder_authorization.guarded_merchant_identity_settings(uuid,jsonb,timestamptz)'),
    pg_catalog.to_regprocedure('public.update_merchant_identity_settings(uuid,jsonb,timestamptz)')
  );
BEGIN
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
