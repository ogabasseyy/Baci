-- A shopper's clock cannot extend the 24-hour Santa admission deadline.
\set ON_ERROR_STOP on
BEGIN;
\ir santa_wish_offer_fixture.inc.sql

DO $test$
DECLARE
  merchant constant uuid := '5a7a0000-0000-4000-8000-000000000002';
  product constant uuid := '5a7a0000-0000-4000-8000-000000000003';
  agentic jsonb := auth.jwt();
  bootstrap jsonb := jsonb_build_object(
    'role', 'commerce_cart_shopper', 'cart_merchant_id', merchant,
    'cart_principal_id', 'santa-clock', 'cart_scope', 'bootstrap',
    'exp', extract(epoch FROM now() + interval '5 minutes')::bigint
  );
  terms jsonb := jsonb_build_object(
    'productId', product, 'currency', 'NGN', 'catalogUnitPriceMinor', 100000,
    'grantedUnitPriceMinor', 98000, 'expiresAt', '2099-01-01T00:00:00Z'
  );
  line jsonb := jsonb_build_object(
    'isSantaOffer', true, 'quantity', 1, 'item', jsonb_build_object('productId', product),
    'negotiatedUnitPriceMinor', 98000, 'negotiationStatus', 'accepted'
  );
  authority jsonb;
  bad_line jsonb;
  offer uuid;
  c uuid;
  id_line uuid;
  admitted jsonb;
  r jsonb;
  role_name text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy pol JOIN pg_catalog.pg_class t ON pol.polrelid = t.oid
    WHERE t.oid = 'private.santa_wish_offers'::regclass AND t.relrowsecurity
      AND pol.polname = 'santa_wish_offers_no_direct_access' AND NOT pol.polpermissive
  ) THEN RAISE EXCEPTION 'missing deny-direct RLS policy'; END IF;
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'commerce_cart_shopper', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'private.santa_wish_offers', 'SELECT, INSERT, UPDATE, DELETE')
       OR has_function_privilege(role_name, 'private.santa_wish_is_live(uuid,uuid,uuid,text,bigint,bigint)', 'EXECUTE')
       OR (role_name <> 'authenticated' AND (
         has_function_privilege(role_name, 'public.issue_santa_wish_offers(jsonb)', 'EXECUTE')
         OR has_function_privilege(role_name, 'public.validate_santa_wish_offer(uuid,uuid,text,bigint,bigint)', 'EXECUTE')
       )) THEN RAISE EXCEPTION 'unintended Santa grant access: %', role_name; END IF;
  END LOOP;
  FOR authority IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    agentic - 'exp', agentic || '{"exp":"bad"}'::jsonb,
    agentic - 'agentic_context', agentic - 'agentic_merchant_id', agentic || '{"exp":1}'::jsonb,
    agentic || '{"agentic_merchant_slug":"other"}'::jsonb,
    agentic || jsonb_build_object('sub', gen_random_uuid())
  )) LOOP
    PERFORM set_config('request.jwt.claims', authority::text, true);
    BEGIN
      PERFORM public.issue_santa_wish_offers(jsonb_build_array(terms));
      RAISE EXCEPTION 'non-agentic or mismatched claims issued a grant';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;

  PERFORM set_config('request.jwt.claims', agentic::text, true);
  BEGIN
    PERFORM public.issue_santa_wish_offers(jsonb_build_array(terms,terms,terms,terms));
    RAISE EXCEPTION 'oversized issuance succeeded';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'invalid_offers' THEN RAISE; END IF; END;
  BEGIN
    PERFORM public.issue_santa_wish_offers(jsonb_build_array(terms,terms || '{"grantedUnitPriceMinor":1}'::jsonb));
    RAISE EXCEPTION 'unapproved price issued';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'invalid_offer' THEN RAISE; END IF; END;
  IF EXISTS (SELECT 1 FROM private.santa_wish_offers WHERE merchant_id = merchant) THEN
    RAISE EXCEPTION 'failed batch left grants';
  END IF;
  r := public.issue_santa_wish_offers(jsonb_build_array(terms))->0;
  offer := (r->>'santaOfferId')::uuid;
  IF NOT EXISTS (
    SELECT 1 FROM private.santa_wish_offers g WHERE g.id = offer
      AND g.issued_at + interval '24 hours' = (r->>'expiresAt')::timestamptz
      AND g.issued_at <= clock_timestamp()
  ) OR public.validate_santa_wish_offer(offer, product, 'NGN', 100000, 98000) IS DISTINCT FROM true
    OR public.validate_santa_wish_offer(offer, product, 'USD', 100000, 98000)
    OR public.validate_santa_wish_offer(offer, product, 'NGN', 99900, 98000)
    OR public.validate_santa_wish_offer(offer, product, 'NGN', 100000, 99000)
    OR public.validate_santa_wish_offer(offer, gen_random_uuid(), 'NGN', 100000, 98000)
    OR public.validate_santa_wish_offer(gen_random_uuid(), product, 'NGN', 100000, 98000)
  THEN RAISE EXCEPTION 'Santa grant binding mismatch'; END IF;
  PERFORM set_config('request.jwt.claims', (agentic - 'agentic_context')::text, true);
  IF public.validate_santa_wish_offer(offer, product, 'NGN', 100000, 98000) THEN
    RAISE EXCEPTION 'shopper JWT used the agentic validation RPC';
  END IF;
  PERFORM set_config('request.jwt.claims', bootstrap::text, true);
  line := line || jsonb_build_object('santaOfferId', offer);
  r := public.commerce_cart_create('clock-bootstrap-with-item', jsonb_build_array(line), 'NGN');
  IF r->>'ok' IS DISTINCT FROM 'true' OR r#>>'{state,lines,0,isSantaOffer}' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'live bootstrap failed: %', r;
  END IF;
  r := public.commerce_cart_create('clock-bootstrap', '[]', 'NGN');
  c := (r->'state'->>'cartId')::uuid;
  authority := bootstrap || jsonb_build_object(
    'cart_scope', 'session', 'cart_id', c, 'cart_grant_id', r->>'grantId'
  );
  PERFORM set_config('request.jwt.claims', authority::text, true);
  FOR bad_line IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    line - 'santaOfferId', line - 'isSantaOffer', line || '{"santaOfferId":"bad"}'::jsonb,
    line || jsonb_build_object('santaOfferId', gen_random_uuid()),
    line || '{"negotiatedUnitPriceMinor":99000}'::jsonb,
    line || '{"negotiationStatus":"pending"}'::jsonb,
    line || '{"quantity":2}'::jsonb, line || '{"voucherToken":"other"}'::jsonb,
    jsonb_set(line, '{item,options}', '{"color":"different"}')
  )) LOOP
    r := public.commerce_cart_mutate(c, gen_random_uuid()::text, 1, bad_line || '{"type":"add"}'::jsonb);
    IF r->>'code' IS DISTINCT FROM 'invalid_item' THEN RAISE EXCEPTION 'bad add: %', r; END IF;
  END LOOP;
  admitted := public.commerce_cart_mutate(c, 'admit', 1, line || '{"type":"add"}'::jsonb);
  id_line := (admitted->'state'->'lines'->0->>'id')::uuid;
  IF id_line IS NULL OR admitted::text LIKE '%' || offer::text || '%' THEN
    RAISE EXCEPTION 'missing admission or grant leaked in cart: %', admitted;
  END IF;

  PERFORM set_config('request.jwt.claims', agentic::text, true);
  UPDATE private.santa_wish_offers SET issued_at = clock_timestamp() + interval '1 hour' WHERE id = offer;
  IF public.validate_santa_wish_offer(offer, product, 'NGN', 100000, 98000) THEN
    RAISE EXCEPTION 'grant accepted before issuance';
  END IF;
  UPDATE private.santa_wish_offers SET issued_at = clock_timestamp() - interval '23 hours 59 minutes' WHERE id = offer;
  IF NOT public.validate_santa_wish_offer(offer, product, 'NGN', 100000, 98000) THEN
    RAISE EXCEPTION 'grant rejected inside 24-hour window';
  END IF;
  -- Expire by backdating ONLY the disposable database fixture. The client
  -- can send a forged future timestamp but the locked writer must reject it.
  UPDATE private.santa_wish_offers SET issued_at = clock_timestamp() - interval '24 hours' WHERE id = offer;
  PERFORM set_config('request.jwt.claims', agentic::text, true);
  IF public.validate_santa_wish_offer(offer, product, 'NGN', 100000, 98000) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'expired grant passed legacy lookup';
  END IF;
  PERFORM set_config('request.jwt.claims', bootstrap::text, true);
  r := public.commerce_cart_create('clock-bootstrap-with-item', jsonb_build_array(line), 'NGN');
  IF r->>'ok' IS DISTINCT FROM 'true' OR r->>'replayed' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'creation replay lost committed grant: %', r;
  END IF;
  r := public.commerce_cart_create('expired-create', jsonb_build_array(line), 'NGN');
  IF r->>'code' IS DISTINCT FROM 'invalid_item' THEN RAISE EXCEPTION 'expired create: %', r; END IF;
  PERFORM set_config('request.jwt.claims', authority::text, true);
  r := public.commerce_cart_mutate(c, 'admit', 1, line || '{"type":"add"}'::jsonb);
  IF r->>'replayed' IS DISTINCT FROM 'true' OR r->>'ok' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'admitted retry was rejected: %', r;
  END IF;
  r := public.commerce_cart_mutate(c, 'reprice', 2, jsonb_build_object(
    'type', 'set_negotiated_price', 'lineId', id_line, 'negotiatedUnitPriceMinor', 99000
  ));
  IF r->>'code' IS DISTINCT FROM 'invalid_item' THEN RAISE EXCEPTION 'reprice: %', r; END IF;
  r := public.commerce_cart_mutate(c, 'retain', 2, jsonb_build_object(
    'type', 'replace', 'lines', jsonb_build_array(line - 'santaOfferId')
  ));
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'stored line lost: %', r; END IF;
  r := public.commerce_cart_mutate(c, 'discard', (r->'state'->>'version')::integer,
    jsonb_build_object('type','remove','lineId',id_line));
  IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'remove: %', r; END IF;
  FOR bad_line IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    line || '{"type":"add"}'::jsonb,
    line || '{"type":"add","expiresAt":"not a timestamp"}'::jsonb,
    line || '{"type":"add","expiresAt":"2099-01-01T00:00:00Z"}'::jsonb,
    jsonb_build_object('type','replace','lines',jsonb_build_array(line))
  )) LOOP
    r := public.commerce_cart_mutate(c, gen_random_uuid()::text,
      (SELECT version FROM public.commerce_carts WHERE id = c), bad_line);
    IF r->>'code' IS DISTINCT FROM 'invalid_item' THEN RAISE EXCEPTION 'expired write: %', r; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.commerce_cart_lines WHERE cart_id = c) THEN
    RAISE EXCEPTION 'expired write left a line';
  END IF;
  PERFORM set_config('request.jwt.claims', agentic::text, true);
  r := public.issue_santa_wish_offers(jsonb_build_array(terms - 'expiresAt'))->0;
  line := line || jsonb_build_object('santaOfferId', r->>'santaOfferId');
  PERFORM set_config('request.jwt.claims', authority::text, true);
  r := public.commerce_cart_mutate(c, 'fresh-replace', (SELECT version FROM public.commerce_carts WHERE id = c),
    jsonb_build_object('type','replace','lines',jsonb_build_array(line)));
  IF r->>'ok' IS DISTINCT FROM 'true' OR r#>>'{state,lines,0,isSantaOffer}' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'fresh replacement failed: %', r;
  END IF;
END;
$test$;
ROLLBACK;
