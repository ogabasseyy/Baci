-- Reserve the platform landing-page route prefixes 'for' and 'compare'.
--
-- /for/<vertical> and /compare/<competitor> now serve platform SEO landing
-- pages on the root domain. If a merchant holds either slug (or a retired alias
-- for either slug), root-domain requests to /for/* or /compare/* could be
-- redirected to that merchant instead of rendering the platform landing pages.
-- This replaces is_reserved_merchant_slug() with the same list as
-- 20261120110000 plus 'for' and 'compare', and safely moves any existing
-- store/alias off those two labels.
-- MUST stay in sync with RESERVED_PATHS in apps/web/src/lib/validation.ts and
-- PLATFORM_ROOT_ROUTE_SEGMENTS in apps/web/src/lib/proxy/routing-constants.ts.
-- CREATE OR REPLACE keeps the existing EXECUTE grants.

CREATE OR REPLACE FUNCTION public.is_reserved_merchant_slug(p_slug text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $$
  SELECT lower(btrim(COALESCE(p_slug, ''))) = ANY (ARRAY[
    -- infra subdomains
    'www','app','api','admin','dashboard','mail','smtp',
    'assets','static','cdn','status','support','help',
    -- chat engine host (chat.<root domain>), shared by every merchant
    'chat',
    -- storefront route words (RESERVED_PATHS)
    'cart','checkout','auth','login','logout','builder','onboarding','preview',
    'about','contact','blog','pricing','terms','privacy','faq','features','demo',
    'developers','track','invite','reset-password','template-preview','orders',
    'saved','addresses','reviews','wallet','repairs','swap','account',
    'delete-account','images','product','staff',
    -- platform (auth) route pages under apps/web/src/app/(auth)/
    'signup','forgot-password','update-password','verify',
    -- platform SEO landing-page route prefixes under apps/web/src/app/(platform)/
    'for','compare'
  ]);
$$;

-- ----------------------------------------------------------------------------
-- Safety net for any existing store or retired alias holding 'for' or 'compare'.
-- Scoped strictly to those two newly reserved labels.
-- ----------------------------------------------------------------------------
DO $backfill$
DECLARE
  r        record;
  v_safe   text;
  v_gone   integer;
BEGIN
  PERFORM set_config('app.slug_rename_allowed', 'on', true);
  FOR r IN
    SELECT id, slug FROM public.merchants
    WHERE lower(btrim(slug)) IN ('for', 'compare')
  LOOP
    v_safe := public.generate_slug(r.slug || '-store');
    UPDATE public.domains d
    SET domain = v_safe || substr(d.domain, position('.' in d.domain))
    WHERE d.merchant_id = r.id
      AND d.domain_type = 'subdomain'
      AND position('.' in d.domain) > 0
      AND lower(btrim(left(d.domain, position('.' in d.domain) - 1))) IN ('for', 'compare');
    UPDATE public.merchants SET slug = v_safe WHERE id = r.id;
    RAISE WARNING 'Moved store off the reserved slug % -> % (merchant %); no alias kept', r.slug, v_safe, r.id;
  END LOOP;
  PERFORM set_config('app.slug_rename_allowed', 'off', true);

  DELETE FROM public.merchant_slug_aliases
  WHERE lower(btrim(old_slug)) IN ('for', 'compare');
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  IF v_gone > 0 THEN
    RAISE WARNING 'Removed % retired alias row(s) for reserved slugs for/compare', v_gone;
  END IF;
END
$backfill$;
