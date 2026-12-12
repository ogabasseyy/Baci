-- The server, never a client-echoed line field, identifies an admitted add.
\set ON_ERROR_STOP on
BEGIN;
\ir santa_wish_offer_fixture.inc.sql

DO $test$
DECLARE
  merchant constant uuid := '5a7a0000-0000-4000-8000-000000000002';
  product constant uuid := '5a7a0000-0000-4000-8000-000000000003';
  claim jsonb := jsonb_build_object(
    'role', 'commerce_cart_shopper', 'cart_merchant_id', merchant,
    'cart_principal_id', 'santa-add-owner', 'cart_scope', 'bootstrap',
    'exp', extract(epoch FROM now() + interval '5 minutes')::bigint
  );
  r jsonb;
  offer_id text;
  new_line jsonb;
  original uuid;
  cart uuid;
  second_grant uuid := gen_random_uuid();
BEGIN
  r := public.issue_santa_wish_offers(jsonb_build_array(jsonb_build_object(
    'productId', product, 'currency', 'NGN',
    'catalogUnitPriceMinor', 100000, 'grantedUnitPriceMinor', 98000
  )));
  offer_id := r->0->>'santaOfferId';
  new_line := jsonb_build_object(
    'item', jsonb_build_object('productId', product), 'quantity', 1,
    'isSantaOffer', true, 'santaOfferId', offer_id, 'santaOperationId', 'forged',
    'negotiatedUnitPriceMinor', 98000, 'negotiationStatus', 'accepted'
  );
  PERFORM set_config('request.jwt.claims', claim::text, true);
  r := public.commerce_cart_create('empty-cart', '[]', 'NGN');
  cart := (r#>>'{state,cartId}')::uuid;
  claim := claim || jsonb_build_object(
    'cart_scope', 'session', 'cart_id', cart, 'cart_grant_id', r->>'grantId'
  );
  PERFORM set_config('request.jwt.claims', claim::text, true);
  r := public.commerce_cart_mutate(cart, 'original-add', 1, new_line || '{"type":"add"}'::jsonb);
  original := (r#>>'{state,lines,0,id}')::uuid;
  IF original IS NULL OR r#>>'{state,lines,0,santaOperationId}' IS DISTINCT FROM 'original-add'
    OR r::text LIKE '%' || offer_id || '%' OR r::text LIKE '%santa-add-owner%'
  THEN RAISE EXCEPTION 'incorrect Santa line provenance or secret exposure: %', r; END IF;
  r := public.commerce_cart_mutate(cart, 'original-add', 1, new_line || '{"type":"add"}'::jsonb);
  IF r->>'replayed' IS DISTINCT FROM 'true'
    OR r#>>'{state,lines,0,santaOperationId}' IS DISTINCT FROM 'original-add'
  THEN RAISE EXCEPTION 'replay lost operation provenance: %', r; END IF;

  -- A second cart principal can see the committed quote, but cannot use it
  -- to infer ownership even when both devices picked the same operation ID.
  INSERT INTO public.commerce_cart_grants(id, merchant_id, cart_id, principal_id, expires_at)
  VALUES (second_grant, merchant, cart, 'other-device', now() + interval '1 hour');
  PERFORM set_config('request.jwt.claims', (claim || jsonb_build_object(
    'cart_principal_id', 'other-device', 'cart_grant_id', second_grant
  ))::text, true);
  r := public.commerce_cart_snapshot(cart);
  IF r#>>'{state,lines,0,id}' IS DISTINCT FROM original::text OR r::text LIKE '%santaOperationId%'
  THEN RAISE EXCEPTION 'line ownership exposed across principals: %', r; END IF;
  PERFORM set_config('request.jwt.claims', claim::text, true);
  r := public.commerce_cart_snapshot(cart);
  IF r#>>'{state,lines,0,santaOperationId}' IS DISTINCT FROM 'original-add'
  THEN RAISE EXCEPTION 'owner lost operation provenance: %', r; END IF;

  -- Replace may echo the original lane, with or without the grant. An unrelated
  -- ordinary line must not acquire an operation marker from the caller.
  r := public.commerce_cart_mutate(cart, 'preserve', 2, jsonb_build_object(
    'type', 'replace', 'lines', jsonb_build_array(new_line - 'santaOfferId', jsonb_build_object(
      'item', jsonb_build_object('productId', product), 'quantity', 1, 'santaOperationId', 'forged'
    ))
  ));
  IF r->>'ok' IS DISTINCT FROM 'true' OR NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(r#>'{state,lines}') l
    WHERE l->>'id' = original::text AND l->>'santaOperationId' = 'original-add'
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(r#>'{state,lines}') l
    WHERE l->>'id' <> original::text AND l ? 'santaOperationId'
  ) THEN RAISE EXCEPTION 'replace mutated operation ownership: %', r; END IF;

  r := public.commerce_cart_mutate(cart, 'clear', 3, '{"type":"clear"}'::jsonb);
  IF r->>'ok' IS DISTINCT FROM 'true' OR EXISTS (
    SELECT 1 FROM private.santa_cart_add_sources WHERE line_id = original
  ) THEN RAISE EXCEPTION 'removed line retained ownership: %', r; END IF;
  r := public.commerce_cart_mutate(cart, 'new-replace', 4,
    jsonb_build_object('type','replace','lines',jsonb_build_array(new_line)));
  IF r->>'ok' IS DISTINCT FROM 'true' OR r::text LIKE '%santaOperationId%'
  THEN RAISE EXCEPTION 'a fresh replace manufactured ownership: %', r; END IF;
  r := public.commerce_cart_mutate(cart, 'clear-again', 5, '{"type":"clear"}'::jsonb);
  r := public.commerce_cart_mutate(cart, 'new-add', 6, new_line || '{"type":"add"}'::jsonb);
  IF r#>>'{state,lines,0,santaOperationId}' IS DISTINCT FROM 'new-add'
    OR r#>>'{state,lines,0,id}' IS NOT DISTINCT FROM original::text
  THEN RAISE EXCEPTION 're-add retained stale provenance: %', r; END IF;
END;
$test$;
ROLLBACK;
