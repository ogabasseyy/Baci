BEGIN;
-- Rerunnable cleanup and seed use the fixture owner as their database audit actor.
SET LOCAL app.audit_actor_user_id = '11111111-1111-4111-8111-111111111221';
DELETE FROM public.jumia_product_export_batch_items
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_batch_feeds
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_batches
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_selections
WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.products WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.categories WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.marketplace_integrations WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.merchants WHERE id = '22222222-2222-4222-8222-222222222221';
DELETE FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111221';
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES (
  '11111111-1111-4111-8111-111111111221', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'jumia-batch-race@example.test', 'test',
  now(), now(), now(), '{}'::jsonb, '{}'::jsonb
);
INSERT INTO public.merchants (
  id, user_id, email, business_name, slug, plan_tier, premium_features
) VALUES (
  '22222222-2222-4222-8222-222222222221', '11111111-1111-4111-8111-111111111221',
  'jumia-batch-race@example.test', 'Batch Race', 'jumia-batch-race', 'pro', '[]'
);
INSERT INTO public.categories (id, merchant_id, name, slug, is_active) VALUES (
  '33333333-3333-4333-8333-333333333221', '22222222-2222-4222-8222-222222222221',
  'Gaming', 'batch-race-gaming', true
);
INSERT INTO public.products (
  id, merchant_id, name, description, price, status, sku, stock,
  stock_quantity, manage_stock, has_variants, category, category_id, images
) VALUES (
  '44444444-4444-4444-8444-444444444221', '22222222-2222-4222-8222-222222222221',
  'Race controller', 'Controller', 12000, 'active', 'RACE-1', 5, 5, true, false,
  'Gaming', '33333333-3333-4333-8333-333333333221', '[]'::jsonb
);
INSERT INTO public.marketplace_integrations (
  id, merchant_id, platform, shop_id, marketplace_key, country_code, is_active
) VALUES (
  '55555555-5555-4555-8555-555555555221', '22222222-2222-4222-8222-222222222221',
  'jumia', 'shop-batch-race', 'business-client-race', 'NG', true
);
SET LOCAL app.audit_actor_user_id TO DEFAULT;
SELECT pg_catalog.set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', '11111111-1111-4111-8111-111111111221'
)::text, true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('test.jumia_batch_race_selection', selection_id::text, false)
FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221',
  '33333333-3333-4333-8333-333333333221'
);
RESET ROLE;
COMMIT;

DO $race$
DECLARE
  v_connection text;
  v_a_pid integer;
  v_b_pid integer;
  v_intent jsonb;
  v_query text;
  v_a_status text;
  v_a_replayed boolean;
  v_b_status text;
  v_b_replayed boolean;
  v_blocked boolean := false;
  v_spins integer;
BEGIN
  v_connection := pg_temp.jumia_dblink_conn();
  PERFORM dblink_connect('jumia_r2_a', v_connection);
  PERFORM dblink_connect('jumia_r2_b', v_connection);
  SELECT pid INTO v_a_pid FROM dblink('jumia_r2_a', 'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO v_b_pid FROM dblink('jumia_r2_b', 'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  v_intent := jsonb_build_object(
    'merchantId', '22222222-2222-4222-8222-222222222221',
    'integrationId', '55555555-5555-4555-8555-555555555221',
    'businessClientCode', 'business-client-race',
    'idempotencyKey', 'jumia-race-key-001',
    'selectionId', current_setting('test.jumia_batch_race_selection'),
    'sourceCategoryId', '33333333-3333-4333-8333-333333333221',
    'productIds', jsonb_build_array('44444444-4444-4444-8444-444444444221'),
    'sourceVersions', (SELECT jsonb_agg(jsonb_build_object(
      'productId', item.product_id, 'sourceVersion', item.source_version
    ) ORDER BY item.product_id)
      FROM public.jumia_product_export_selection_items AS item
      WHERE item.selection_id = current_setting('test.jumia_batch_race_selection')::uuid),
    'items', jsonb_build_array(jsonb_build_object(
      'productId', '44444444-4444-4444-8444-444444444221', 'variantId', NULL,
      'parentSku', 'RACE-1', 'sellerSku', 'RACE-1', 'jumiaCategoryCode', '1900',
      'mappingIntent', '{}'::jsonb
    ))
  );
  v_query := format(
    'SELECT status, replayed FROM public.create_jumia_product_export_batch_intent(%L::jsonb)',
    v_intent::text
  );
  PERFORM dblink_exec('jumia_r2_a', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_r2_b', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_r2_a', $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_r2_a', $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_r2_b', $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_r2_b', $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_r2_a', 'BEGIN');
  SELECT status, replayed INTO v_a_status, v_a_replayed
  FROM dblink('jumia_r2_a', v_query) AS result(status text, replayed boolean);
  IF v_a_status <> 'preflight' OR v_a_replayed THEN
    RAISE EXCEPTION 'first concurrent intent did not create exactly one preflight batch';
  END IF;
  PERFORM dblink_send_query('jumia_r2_b', v_query);
  FOR v_spins IN 1..300 LOOP
    IF v_a_pid = ANY(pg_catalog.pg_blocking_pids(v_b_pid)) THEN
      v_blocked := true;
      EXIT;
    END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'second same-key intent did not wait for the first transaction';
  END IF;
  PERFORM dblink_exec('jumia_r2_a', 'COMMIT');
  SELECT status, replayed INTO v_b_status, v_b_replayed
  FROM dblink_get_result('jumia_r2_b') AS result(status text, replayed boolean);
  PERFORM * FROM dblink_get_result('jumia_r2_b') AS result(status text, replayed boolean);
  IF v_b_status <> 'preflight' OR NOT v_b_replayed THEN
    RAISE EXCEPTION 'racing same-key request did not replay the original batch';
  END IF;
  PERFORM pg_catalog.set_config('test.jumia_batch_race_result',
    v_a_status || ':' || v_a_replayed::text || '|' || v_b_status || ':' || v_b_replayed::text, false);
  PERFORM dblink_disconnect('jumia_r2_a');
  PERFORM dblink_disconnect('jumia_r2_b');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_r2_a', 'jumia_r2_b');
  RAISE;
END;
$race$;

SELECT is(current_setting('test.jumia_batch_race_result'), 'preflight:false|preflight:true',
  'two concurrent equivalent requests persist one batch and the second observes replay');
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batches
  WHERE merchant_id = '22222222-2222-4222-8222-222222222221'
    AND idempotency_key = 'jumia-race-key-001'), 1,
  'concurrent same-key requests leave exactly one durable intent');
