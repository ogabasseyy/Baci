-- Allow `edge_anonymous_cart` to enroll merchants in single-browser anonymous
-- server carts, single-use `/cart#handoff` pairing, and checkout preparation
-- without unlocking paid multi-device `shared_cart` features (`shared_cart_accounts`,
-- `shared_cart_realtime`, legacy bridges, Chatwoot cart writes, or MCP OAuth seeding).

CREATE OR REPLACE FUNCTION public.commerce_cart_guard_canonical_features()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  feature text;
  normalized text;
BEGIN
  IF NEW.premium_features IS NULL THEN
    RETURN NEW;
  END IF;
  IF pg_catalog.jsonb_typeof(NEW.premium_features) <> 'array' THEN
    RETURN NEW;
  END IF;
  FOR feature IN
    SELECT value FROM pg_catalog.jsonb_array_elements_text(NEW.premium_features)
  LOOP
    normalized := pg_catalog.lower(
      pg_catalog.regexp_replace(
        feature,
        '^[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
        '',
        'g'
      )
    );
    IF normalized IN (
        'edge_anonymous_cart',
        'shared_cart',
        'shared_cart_realtime',
        'shared_cart_accounts',
        'shared_cart_native'
      )
      AND feature <> normalized THEN
      RAISE EXCEPTION 'shared cart premium_features values must be exact lowercase: %', feature
        USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $edge_anonymous_cart$
DECLARE
  v_proc text;
  v_def text;
  v_cart_needle constant text := $n$AND m.premium_features @> '["shared_cart"]'::jsonb$n$;
  v_cart_replacement constant text := $r$AND (m.premium_features @> '["shared_cart"]'::jsonb OR m.premium_features @> '["edge_anonymous_cart"]'::jsonb)$r$;
  v_snap_shared_needle constant text := $n$AND (resolved.merchant_data->'premium_features') ? 'shared_cart',$n$;
  v_snap_shared_replacement constant text := $r$AND ((resolved.merchant_data->'premium_features') ? 'shared_cart' OR (resolved.merchant_data->'premium_features') ? 'edge_anonymous_cart'),$r$;
  v_snap_accounts_needle constant text := $n$AND (resolved.merchant_data->'premium_features') ? 'shared_cart_accounts',$n$;
  v_snap_accounts_replacement constant text := $r$AND (resolved.merchant_data->'premium_features') ? 'shared_cart' AND (resolved.merchant_data->'premium_features') ? 'shared_cart_accounts',$r$;
  v_snap_realtime_needle constant text := $n$AND (resolved.merchant_data->'premium_features') ? 'shared_cart_realtime'$n$;
  v_snap_realtime_replacement constant text := $r$AND (resolved.merchant_data->'premium_features') ? 'shared_cart' AND (resolved.merchant_data->'premium_features') ? 'shared_cart_realtime'$r$;
  v_lifecycle_needle constant text := $n$NOT (coalesce(snap->'enrolled','[]'::jsonb) @> '["shared_cart"]'::jsonb)$n$;
  v_lifecycle_replacement constant text := $r$NOT (coalesce(snap->'enrolled','[]'::jsonb) @> '["shared_cart"]'::jsonb OR coalesce(snap->'enrolled','[]'::jsonb) @> '["edge_anonymous_cart"]'::jsonb)$r$;
BEGIN
  FOREACH v_proc IN ARRAY ARRAY[
    'public.commerce_cart_create_device_impl(text, jsonb, text)',
    'public.commerce_cart_mutate_authorized_impl(uuid, text, integer, jsonb)',
    'public.commerce_cart_issue_handoff_device_impl(text, uuid, uuid, text, jsonb)',
    'public.commerce_cart_preview_handoff(uuid, text)',
    'public.commerce_cart_redeem_handoff_coverage_impl(text, uuid, text, text, text, uuid, integer, integer, jsonb, jsonb)',
    'public.commerce_cart_prepare_checkout(uuid, integer, text)',
    'public.commerce_cart_delivery_context(uuid, integer, integer)'
  ]
  LOOP
    v_def := pg_catalog.pg_get_functiondef(v_proc::pg_catalog.regprocedure);
    IF pg_catalog.strpos(v_def, 'edge_anonymous_cart') = 0 THEN
      IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_cart_needle, '')))
           / pg_catalog.length(v_cart_needle) <> 1 THEN
        RAISE EXCEPTION 'edge_anonymous_cart needle count mismatch in %', v_proc;
      END IF;
      EXECUTE pg_catalog.replace(v_def, v_cart_needle, v_cart_replacement);
    END IF;
  END LOOP;

  v_def := pg_catalog.pg_get_functiondef(
    'public.resolve_storefront_public_snapshot_v2(text)'::pg_catalog.regprocedure
  );
  IF pg_catalog.strpos(v_def, 'edge_anonymous_cart') = 0 THEN
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_snap_shared_needle, '')))
         / pg_catalog.length(v_snap_shared_needle) <> 1
       OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_snap_accounts_needle, '')))
         / pg_catalog.length(v_snap_accounts_needle) <> 1
       OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_snap_realtime_needle, '')))
         / pg_catalog.length(v_snap_realtime_needle) <> 1 THEN
      RAISE EXCEPTION 'edge_anonymous_cart snapshot hint contract changed';
    END IF;
    v_def := pg_catalog.replace(v_def, v_snap_shared_needle, v_snap_shared_replacement);
    v_def := pg_catalog.replace(v_def, v_snap_accounts_needle, v_snap_accounts_replacement);
    v_def := pg_catalog.replace(v_def, v_snap_realtime_needle, v_snap_realtime_replacement);
    EXECUTE v_def;
  END IF;

  v_def := pg_catalog.pg_get_functiondef(
    'public.experience_request_lifecycle(uuid, uuid, bigint, text, jsonb, uuid)'::pg_catalog.regprocedure
  );
  IF pg_catalog.strpos(v_def, 'edge_anonymous_cart') = 0 THEN
    IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_lifecycle_needle, '')))
         / pg_catalog.length(v_lifecycle_needle) <> 1 THEN
      RAISE EXCEPTION 'edge_anonymous_cart experience lifecycle contract changed';
    END IF;
    EXECUTE pg_catalog.replace(v_def, v_lifecycle_needle, v_lifecycle_replacement);
  END IF;
END
$edge_anonymous_cart$;

CREATE OR REPLACE FUNCTION public.resolve_storefront_cart_preview_merchant(
  p_identifier uuid
)
RETURNS TABLE (
  id uuid,
  slug text,
  business_name text,
  is_published boolean,
  custom_domain text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    m.id,
    m.slug::text AS slug,
    COALESCE(m.business_name, '')::text AS business_name,
    COALESCE(m.is_published, false) AS is_published,
    primary_domain.domain::text AS custom_domain
  FROM public.merchants AS m
  LEFT JOIN LATERAL (
    SELECT d.domain
    FROM public.domains AS d
    WHERE d.merchant_id = m.id
      AND d.is_primary = true
      AND d.status = 'active'
    ORDER BY d.updated_at DESC NULLS LAST, d.created_at DESC NULLS LAST, d.id
    LIMIT 1
  ) AS primary_domain ON true
  WHERE p_identifier IS NOT NULL
    AND m.id = p_identifier
    AND m.is_published IS TRUE
  LIMIT 1;
$$;

COMMENT ON FUNCTION public.resolve_storefront_cart_preview_merchant(uuid) IS
  'Resolves published merchant identity fields by UUID exclusively for p-<32hex>-<build>.baci-preview.com cart origin hints.';

REVOKE ALL ON FUNCTION public.resolve_storefront_cart_preview_merchant(uuid)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_cart_preview_merchant(uuid)
  TO anon, authenticated, service_role;
