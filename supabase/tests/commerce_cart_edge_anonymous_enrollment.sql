-- Verifies `edge_anonymous_cart` canonical guard, public snapshot hint
-- isolation, and anonymous cart/handoff/checkout function enrollment while
-- keeping paid `shared_cart` account/realtime predicates unchanged.

BEGIN;

SELECT pg_catalog.set_config(
  'app.audit_actor_user_id',
  '98989898-9898-4898-8898-000000000099',
  true
);

INSERT INTO auth.users (id, email)
VALUES ('98989898-9898-4898-8898-000000000099', 'edge-anon-actor@example.test');

DO $$
DECLARE
  v_actor uuid := '98989898-9898-4898-8898-000000000099';
  v_merchant uuid := '98989898-9898-4898-8898-989898989898';
  v_rejected boolean := false;
  v_data jsonb;
  v_def text;
BEGIN
  INSERT INTO public.merchants (
    id,
    user_id,
    slug,
    business_name,
    email,
    is_published,
    premium_features
  ) VALUES (
    v_merchant,
    v_actor,
    'edge-anon-cart-check',
    'Edge Anon Check',
    'edge-anon@example.test',
    true,
    '[]'::jsonb
  );

  BEGIN
    UPDATE public.merchants
    SET premium_features = '[" Edge_Anonymous_Cart "]'::jsonb
    WHERE id = v_merchant;
  EXCEPTION WHEN invalid_parameter_value THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'non-canonical edge_anonymous_cart value must be rejected';
  END IF;

  UPDATE public.merchants
  SET premium_features = '["edge_anonymous_cart", "shared_cart_accounts", "shared_cart_realtime"]'::jsonb
  WHERE id = v_merchant;

  SELECT merchant_data INTO STRICT v_data
  FROM public.resolve_storefront_public_snapshot_v2('edge-anon-cart-check');

  IF v_data->'shared_cart_enabled' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'edge_anonymous_cart must light up anonymous shared_cart_enabled hint';
  END IF;
  IF v_data->'shared_cart_accounts_enabled' IS DISTINCT FROM 'false'::jsonb
     OR v_data->'shared_cart_realtime_enabled' IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'edge_anonymous_cart must not enable paid account or realtime hints without shared_cart';
  END IF;

  SELECT pg_catalog.pg_get_functiondef(
    'public.commerce_cart_account_identity()'::pg_catalog.regprocedure
  ) INTO v_def;
  IF pg_catalog.strpos(v_def, 'edge_anonymous_cart') > 0 THEN
    RAISE EXCEPTION 'commerce_cart_account_identity must remain gated on shared_cart';
  END IF;

  SELECT pg_catalog.pg_get_functiondef(
    'public.commerce_cart_receive_authorized(text)'::pg_catalog.regprocedure
  ) INTO v_def;
  IF pg_catalog.strpos(v_def, 'edge_anonymous_cart') > 0 THEN
    RAISE EXCEPTION 'commerce_cart_receive_authorized must remain gated on shared_cart';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.resolve_storefront_cart_preview_merchant(v_merchant) AS p
    WHERE p.id = v_merchant AND p.slug = 'edge-anon-cart-check' AND p.is_published IS TRUE
  ) THEN
    RAISE EXCEPTION 'resolve_storefront_cart_preview_merchant must resolve published merchant by UUID';
  END IF;

  UPDATE public.merchants
  SET is_published = false
  WHERE id = v_merchant;

  IF EXISTS (
    SELECT 1
    FROM public.resolve_storefront_cart_preview_merchant(v_merchant)
  ) THEN
    RAISE EXCEPTION 'resolve_storefront_cart_preview_merchant must never return unpublished merchants';
  END IF;
END $$;

ROLLBACK;
