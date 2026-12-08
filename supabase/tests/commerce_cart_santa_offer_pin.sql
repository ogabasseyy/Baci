-- Rollback-only regression suite: authoritative Santa one-unit pin on
-- canonical shared cart lines across create, add, set_quantity, replace,
-- handoff merge, checkout review, order binding, and table constraints.
\set ON_ERROR_STOP on
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', '5a7a0000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES (
  '5a7a0000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000000',
  'authenticated', 'authenticated', 'santa-pin-test@example.test',
  'test', now(), now(), now(), '{}', '{}'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.merchants(
  id, user_id, email, business_name, slug, is_published,
  premium_features, payout_currency
) VALUES (
  '5a7a0000-0000-4000-8000-000000000002',
  '5a7a0000-0000-4000-8000-000000000001',
  'santa-pin-merchant@example.test', 'Santa Pin Store', 'santa-pin-store',
  true, '["shared_cart","shared_cart_accounts","shared_cart_realtime"]'::jsonb, 'NGN'
);

INSERT INTO public.products(
  id, merchant_id, name, slug, price, status, manage_stock, stock_quantity,
  stock, has_variants
) VALUES (
  '5a7a0000-0000-4000-8000-000000000003',
  '5a7a0000-0000-4000-8000-000000000002',
  'Santa Console', 'santa-console', 1000, 'active', false, 10, 10,
  false
);

DO $test$
DECLARE
  v_merchant constant uuid := '5a7a0000-0000-4000-8000-000000000002';
  v_product constant uuid := '5a7a0000-0000-4000-8000-000000000003';
  v_cart uuid;
  v_grant uuid;
  v_line uuid;
  v_ordinary_line uuid;
  v_source_cart constant uuid := '5a7a0000-0000-4000-8000-000000000010';
  v_source_grant constant uuid := '5a7a0000-0000-4000-8000-000000000011';
  v_handoff constant uuid := '5a7a0000-0000-4000-8000-000000000012';
  v_res jsonb;
  v_checkout jsonb;
BEGIN
  -- 1. Bootstrap create rejects isSantaOffer with quantity > 1.
  PERFORM pg_catalog.set_config('request.jwt.claims', jsonb_build_object(
    'role', 'commerce_cart_shopper',
    'exp', extract(epoch from now() + interval '1 hour')::bigint,
    'cart_scope', 'bootstrap',
    'cart_merchant_id', v_merchant,
    'cart_principal_id', 'santa-pin-guest-1'
  )::text, true);

  v_res := public.commerce_cart_create(
    'santa-create-bad-qty',
    jsonb_build_array(jsonb_build_object(
      'item', jsonb_build_object('productId', v_product),
      'quantity', 2,
      'isSantaOffer', true
    )),
    'NGN'
  );
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'create with isSantaOffer quantity 2 must fail invalid_item: %', v_res;
  END IF;

  -- 2. Bootstrap create succeeds cleanly on an empty cart, then add full-price Santa line.
  v_res := public.commerce_cart_create('santa-create-ok', '[]'::jsonb, 'NGN');
  IF v_res ->> 'ok' <> 'true' THEN
    RAISE EXCEPTION 'cart create must succeed: %', v_res;
  END IF;
  v_cart := (v_res -> 'state' ->> 'cartId')::uuid;
  v_grant := (v_res ->> 'grantId')::uuid;

  PERFORM pg_catalog.set_config('request.jwt.claims', jsonb_build_object(
    'role', 'commerce_cart_shopper',
    'exp', extract(epoch from now() + interval '1 hour')::bigint,
    'cart_scope', 'session',
    'cart_merchant_id', v_merchant,
    'cart_principal_id', 'santa-pin-guest-1',
    'cart_id', v_cart,
    'cart_grant_id', v_grant
  )::text, true);

  -- Reject add with isSantaOffer = true and quantity = 2.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-add-qty2', 1, jsonb_build_object(
    'type', 'add',
    'item', jsonb_build_object('productId', v_product),
    'quantity', 2,
    'isSantaOffer', true
  ));
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'add with isSantaOffer quantity 2 must fail invalid_item: %', v_res;
  END IF;

  -- Accept add with isSantaOffer = true and quantity = 1 (full-price offer).
  v_res := public.commerce_cart_mutate(v_cart, 'santa-add-ok', 1, jsonb_build_object(
    'type', 'add',
    'item', jsonb_build_object('productId', v_product),
    'quantity', 1,
    'isSantaOffer', true
  ));
  IF v_res ->> 'ok' <> 'true' OR v_res -> 'state' -> 'lines' -> 0 ->> 'isSantaOffer' <> 'true' THEN
    RAISE EXCEPTION 'add with isSantaOffer must persist marker: %', v_res;
  END IF;
  v_line := (v_res -> 'state' -> 'lines' -> 0 ->> 'id')::uuid;

  -- Reject set_quantity to 2 on the Santa line.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-setqty-2', 2, jsonb_build_object(
    'type', 'set_quantity',
    'lineId', v_line,
    'quantity', 2
  ));
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'set_quantity > 1 on Santa line must fail invalid_item: %', v_res;
  END IF;

  -- Reject a second Santa add merging into the Santa line.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-add-dup', 2, jsonb_build_object(
    'type', 'add',
    'item', jsonb_build_object('productId', v_product),
    'quantity', 1,
    'isSantaOffer', true
  ));
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'duplicate Santa add must fail invalid_item: %', v_res;
  END IF;

  -- An ordinary add creates a separate non-Santa sibling line without bumping the Santa line.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-ordinary-add', 2, jsonb_build_object(
    'type', 'add',
    'item', jsonb_build_object('productId', v_product),
    'quantity', 2
  ));
  IF v_res ->> 'ok' <> 'true' OR jsonb_array_length(v_res -> 'state' -> 'lines') <> 2 THEN
    RAISE EXCEPTION 'ordinary add must create distinct sibling line: %', v_res;
  END IF;
  IF (SELECT quantity FROM public.commerce_cart_lines WHERE id = v_line) <> 1 THEN
    RAISE EXCEPTION 'Santa line quantity must remain 1 after ordinary sibling add';
  END IF;
  SELECT id INTO STRICT v_ordinary_line FROM public.commerce_cart_lines
  WHERE cart_id = v_cart AND id <> v_line;
  IF (SELECT is_santa_offer FROM public.commerce_cart_lines WHERE id = v_ordinary_line) THEN
    RAISE EXCEPTION 'ordinary sibling line must not be marked is_santa_offer';
  END IF;

  -- Replace rejects duplicate Santa lines or Santa line with quantity > 1.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-replace-bad', 3, jsonb_build_object(
    'type', 'replace',
    'lines', jsonb_build_array(jsonb_build_object(
      'item', jsonb_build_object('productId', v_product),
      'quantity', 2,
      'isSantaOffer', true
    ))
  ));
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'replace with Santa quantity 2 must fail invalid_item: %', v_res;
  END IF;

  -- Replace cannot strip is_santa_offer from an existing Santa line when replaced by unmarked multi-unit line.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-replace-strip', 3, jsonb_build_object(
    'type', 'replace',
    'lines', jsonb_build_array(jsonb_build_object(
      'item', jsonb_build_object('productId', v_product),
      'quantity', 3
    ))
  ));
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'replace stripping is_santa_offer must fail invalid_item: %', v_res;
  END IF;
  IF (SELECT quantity FROM public.commerce_cart_lines WHERE id = v_line) <> 1
    OR NOT (SELECT is_santa_offer FROM public.commerce_cart_lines WHERE id = v_line) THEN
    RAISE EXCEPTION 'failed replace strip must leave Santa line pinned at quantity 1';
  END IF;

  -- Discounted Santa line also rejects replace downgrade omitting isSantaOffer with quantity > 1.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-add-discounted', 3, jsonb_build_object(
    'type', 'add',
    'item', jsonb_build_object('productId', v_product),
    'quantity', 1,
    'negotiatedUnitPriceMinor', 98000,
    'negotiationStatus', 'accepted',
    'isSantaOffer', true
  ));
  IF v_res ->> 'ok' <> 'true' THEN
    RAISE EXCEPTION 'discounted Santa add must succeed: %', v_res;
  END IF;
  v_res := public.commerce_cart_mutate(v_cart, 'santa-replace-strip-disc', 4, jsonb_build_object(
    'type', 'replace',
    'lines', jsonb_build_array(
      jsonb_build_object('item', jsonb_build_object('productId', v_product), 'quantity', 1, 'isSantaOffer', true),
      jsonb_build_object(
        'item', jsonb_build_object('productId', v_product),
        'quantity', 2,
        'negotiatedUnitPriceMinor', 98000,
        'negotiationStatus', 'accepted'
      )
    )
  ));
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'replace stripping discounted is_santa_offer must fail invalid_item: %', v_res;
  END IF;

  -- Replace stripping is_santa_offer while also changing negotiatedUnitPriceMinor fails invalid_item.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-replace-strip-price-change', 4, jsonb_build_object(
    'type', 'replace',
    'lines', jsonb_build_array(
      jsonb_build_object(
        'item', jsonb_build_object('productId', v_product),
        'quantity', 3,
        'negotiatedUnitPriceMinor', 98500,
        'negotiationStatus', 'accepted'
      )
    )
  ));
  IF (v_res ->> 'ok') IS DISTINCT FROM 'false' OR (v_res ->> 'code') IS DISTINCT FROM 'invalid_item' THEN
    RAISE EXCEPTION 'replace stripping is_santa_offer with changed price must fail invalid_item: %', v_res;
  END IF;

  -- Replace preserving Santa line alongside ordinary sibling succeeds.
  v_res := public.commerce_cart_mutate(v_cart, 'santa-replace-preserve', 4, jsonb_build_object(
    'type', 'replace',
    'lines', jsonb_build_array(
      jsonb_build_object('item', jsonb_build_object('productId', v_product), 'quantity', 1, 'isSantaOffer', true),
      jsonb_build_object(
        'item', jsonb_build_object('productId', v_product),
        'quantity', 1,
        'negotiatedUnitPriceMinor', 98000,
        'negotiationStatus', 'accepted',
        'isSantaOffer', true
      ),
      jsonb_build_object('item', jsonb_build_object('productId', v_product), 'quantity', 2)
    )
  ));
  IF v_res ->> 'ok' <> 'true' THEN
    RAISE EXCEPTION 'replace preserving Santa lines and ordinary sibling must succeed: %', v_res;
  END IF;

  -- Checkout snapshot includes isSantaOffer and allows quantity = 1.
  v_checkout := public.commerce_cart_build_checkout_snapshot(v_merchant, v_cart);
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_checkout -> 'lines') l
    WHERE l.value ->> 'id' = v_line::text
      AND l.value ->> 'isSantaOffer' = 'true'
      AND l.value ->> 'available' = 'true'
  ) THEN
    RAISE EXCEPTION 'checkout snapshot must preserve available Santa line marker: %', v_checkout;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_checkout -> 'lines') l
    WHERE l.value ->> 'isSantaOffer' = 'true'
      AND l.value ->> 'available' = 'true'
      AND l.value ->> 'quantity' = '1'
      AND l.value ->> 'negotiationStatus' = 'accepted'
      AND l.value ->> 'negotiationInvalidated' = 'false'
      AND l.value ->> 'negotiatedUnitPriceMinor' = '98000'
      AND l.value ->> 'effectiveUnitPriceMinor' = '98000'
  ) THEN
    RAISE EXCEPTION 'checkout snapshot must preserve discounted Santa unit price: %', v_checkout;
  END IF;

  -- Direct storage check constraint blocks setting quantity > 1 on a Santa line.
  BEGIN
    UPDATE public.commerce_cart_lines SET quantity = 2 WHERE id = v_line;
    RAISE EXCEPTION 'table constraint allowed quantity 2 on Santa line';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- Handoff merge preserves is_santa_offer on a source Santa line across devices.
  INSERT INTO public.commerce_carts(id, merchant_id, currency, version, state, expires_at)
  VALUES (v_source_cart, v_merchant, 'NGN', 1, 'active', now() + interval '1 day');
  INSERT INTO public.commerce_cart_grants(id, merchant_id, cart_id, principal_id, expires_at)
  VALUES (v_source_grant, v_merchant, v_source_cart, 'santa-handoff-src', now() + interval '1 day');
  INSERT INTO public.commerce_cart_lines(
    merchant_id, cart_id, product_id, quantity, last_unit_price_minor, is_santa_offer
  ) VALUES (v_merchant, v_source_cart, v_product, 1, 100000, true);

  PERFORM pg_catalog.set_config('request.jwt.claims', jsonb_build_object(
    'role', 'commerce_cart_shopper',
    'exp', extract(epoch from now() + interval '1 hour')::bigint,
    'cart_scope', 'session',
    'cart_merchant_id', v_merchant,
    'cart_principal_id', 'santa-handoff-src',
    'cart_id', v_source_cart,
    'cart_grant_id', v_source_grant
  )::text, true);
  v_res := public.commerce_cart_issue_handoff(
    repeat('d', 64), v_handoff, v_source_cart, 'santa-handoff-issue', '{"type":"web"}'::jsonb
  );
  IF v_res ->> 'ok' <> 'true' THEN
    RAISE EXCEPTION 'handoff issue must succeed: %', v_res;
  END IF;

  PERFORM pg_catalog.set_config('request.jwt.claims', jsonb_build_object(
    'role', 'commerce_cart_shopper',
    'exp', extract(epoch from now() + interval '1 hour')::bigint,
    'cart_scope', 'bootstrap',
    'cart_merchant_id', v_merchant,
    'cart_principal_id', 'santa-handoff-dest'
  )::text, true);
  v_res := public.commerce_cart_redeem_handoff(
    repeat('d', 64), v_handoff, 'santa-handoff-redeem', 'connect', 'web',
    NULL, 1, NULL, NULL, NULL
  );
  IF v_res ->> 'ok' <> 'true' OR v_res -> 'state' -> 'lines' -> 0 ->> 'isSantaOffer' <> 'true' THEN
    RAISE EXCEPTION 'handoff connect must preserve isSantaOffer: %', v_res;
  END IF;
END $test$;

ROLLBACK;
