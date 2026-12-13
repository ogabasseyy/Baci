-- Status feeds are all-or-none even when only some targets were superseded.
BEGIN;

DO $$
DECLARE
  fn regprocedure := to_regprocedure(
    'public.apply_jumia_product_status_updates(uuid,uuid,text,text,boolean,timestamptz,jsonb)'
  );
BEGIN
  IF fn IS NULL OR (SELECT prosecdef FROM pg_proc WHERE oid = fn)
    OR has_function_privilege('anon', fn, 'EXECUTE')
    OR has_function_privilege('service_role', fn, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'Missing authenticated-only invoker status guard';
  END IF;
END $$;

INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
VALUES ('00000000-0000-4000-8000-00000000f100','jumia-status@example.test','{}','{}');

-- The audit trigger requires a fixture actor for the merchant seed only.
SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claim.role = 'service_role';
DO $$
DECLARE
  merchant uuid := '00000000-0000-4000-8000-00000000f101';
  product uuid := '00000000-0000-4000-8000-00000000f201';
  variant uuid := '00000000-0000-4000-8000-00000000f202';
BEGIN
  INSERT INTO public.merchants (id, user_id, email, business_name, slug)
  VALUES (merchant, '00000000-0000-4000-8000-00000000f100',
    'jumia-status@example.test', 'Status guard test', 'jumia-status-guard');
  INSERT INTO public.products (id, merchant_id, name, price)
  VALUES (product, merchant, 'Status widget', 1000);
  INSERT INTO public.product_variants (id, product_id, merchant_id, attributes)
  VALUES (variant, product, merchant, '{"size":"XL"}');
  INSERT INTO public.jumia_product_mappings (id, merchant_id, product_id, variant_id,
    jumia_sku, jumia_product_id, jumia_shop_id, marketplace_key, is_active, updated_at, update_token)
  VALUES
    ('00000000-0000-4000-8000-00000000f301', merchant, product, NULL,
     'A', 'remote-a', 'shop', 'NG', true, '2026-12-01Z', NULL),
    ('00000000-0000-4000-8000-00000000f302', merchant, product, variant,
     'B', 'remote-b', 'shop', 'NG', true, '2026-12-01Z', 'newer');
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.role = 'authenticated';
SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-00000000f100';
SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-4000-8000-00000000f100"}';

DO $$
DECLARE
  merchant uuid := '00000000-0000-4000-8000-00000000f101';
  product uuid := '00000000-0000-4000-8000-00000000f201';
  targets jsonb := '[
    {"id":"00000000-0000-4000-8000-00000000f301","jumia_sku":"A","jumia_product_id":"remote-a",
     "expected_active":true,"expected_updated_at":"2026-12-01Z","expected_token":null},
    {"id":"00000000-0000-4000-8000-00000000f302","jumia_sku":"B","jumia_product_id":"remote-b",
     "expected_active":true,"expected_updated_at":"2026-12-01Z","expected_token":"newer"}
  ]';
  stale jsonb;
  scope record;
  token text;
BEGIN
  -- A different authenticated caller must not be able to claim a known baseline.
  BEGIN
    SET LOCAL request.jwt.claim.sub = '00000000-0000-4000-8000-00000000f999';
    SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-4000-8000-00000000f999"}';
    PERFORM public.apply_jumia_product_status_updates(
      merchant, product, 'shop', 'NG', false, now(), targets
    );
    RAISE EXCEPTION 'unrelated caller claimed another merchant mapping';
  EXCEPTION WHEN SQLSTATE '40001' OR insufficient_privilege THEN NULL;
  END;

  FOR scope IN
    SELECT * FROM (VALUES
      (gen_random_uuid(), product, 'shop', 'NG'),
      (merchant, gen_random_uuid(), 'shop', 'NG'),
      (merchant, product, 'other-shop', 'NG'),
      (merchant, product, 'shop', 'GH')
    ) AS wrong_scope(tenant, item, shop, market)
  LOOP
    BEGIN
      PERFORM public.apply_jumia_product_status_updates(
        scope.tenant, scope.item, scope.shop, scope.market, false, now(), targets
      );
      RAISE EXCEPTION 'wrong mapping scope accepted';
    EXCEPTION WHEN SQLSTATE '40001' THEN NULL;
    END;
  END LOOP;

  -- Same-tick newer claim, old unversioned writers, missing/rebound mapping, duplicate target.
  FOREACH stale IN ARRAY ARRAY[
    jsonb_set(targets, '{1,expected_token}', '"older"'),
    jsonb_set(targets, '{1,expected_active}', 'false'),
    jsonb_set(targets, '{1,expected_updated_at}', '"2026-11-30Z"'),
    jsonb_set(targets, '{1,id}', '"00000000-0000-4000-8000-00000000f303"'),
    jsonb_set(targets, '{1,jumia_product_id}', '"old-remote"'),
    jsonb_set(targets, '{1,jumia_sku}', '"old-sku"'),
    jsonb_set(targets, '{1}', targets->0)
  ] LOOP
    BEGIN
      PERFORM public.apply_jumia_product_status_updates(
        merchant, product, 'shop', 'NG', false, now(), stale
      );
      RAISE EXCEPTION 'stale status overwrite';
    EXCEPTION WHEN SQLSTATE '40001' THEN NULL;
    END;
    IF (SELECT count(*) FROM public.jumia_product_mappings
        WHERE product_id = product AND is_active AND updated_at = '2026-12-01Z'
          AND update_token IS NOT DISTINCT FROM CASE jumia_sku WHEN 'B' THEN 'newer' END) <> 2 THEN
      RAISE EXCEPTION 'partial status claim escaped rollback';
    END IF;
  END LOOP;
  BEGIN
    PERFORM public.apply_jumia_product_status_updates(
      merchant, product, 'shop', 'NG', false, now(), targets #- '{0,expected_token}'
    );
    RAISE EXCEPTION 'omitted token treated as an explicit null';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  token := public.apply_jumia_product_status_updates(
    merchant, product, 'shop', 'NG', false, now(), targets
  );
  IF token IS NULL OR token = 'newer' OR
    (SELECT count(*) FROM public.jumia_product_mappings
      WHERE product_id = product AND NOT is_active AND update_token = token) <> 2 THEN
    RAISE EXCEPTION 'status did not rotate both claims';
  END IF;

  PERFORM public.apply_jumia_submitted_price_updates(merchant, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object(
      'id', targets->1->>'id', 'expected_token', token, 'price', 1200
    )), 'price-claim');
  IF NOT EXISTS (SELECT FROM public.jumia_product_mappings
                 WHERE product_id = product AND jumia_sku = 'A' AND update_token = token)
     OR NOT EXISTS (SELECT FROM public.jumia_product_mappings
                    WHERE product_id = product AND jumia_sku = 'B'
                    AND update_token = 'price-claim' AND jumia_price = 1200) THEN
    RAISE EXCEPTION 'combined price subset did not advance independently';
  END IF;
END $$;
ROLLBACK;
