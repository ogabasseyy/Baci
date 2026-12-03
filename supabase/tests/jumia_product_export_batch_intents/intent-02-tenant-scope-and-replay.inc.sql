SELECT throws_ok($$UPDATE public.marketplace_integrations SET platform = 'konga'
  WHERE id = '55555555-5555-4555-8555-555555555511'$$,
  '23503', 'update or delete on table "marketplace_integrations" violates foreign key constraint "jumia_product_export_batches_integration_merchant_fk" on table "jumia_product_export_batches"',
  'active Jumia history cannot be retargeted to another platform');
INSERT INTO public.jumia_product_export_batches (
  id, merchant_id, integration_id, jumia_shop_id, business_client_code, country_code,
  selection_id, source_category_id, idempotency_key, request_contract,
  request_fingerprint, total_items, created_by
) VALUES (
  '66666666-6666-4666-8666-666666666611', '22222222-2222-4222-8222-222222222211',
  '55555555-5555-4555-8555-555555555511', 'shop-batch-ng', 'business-client-batch', 'NG',
  current_setting('test.jumia_batch_selection')::uuid, '33333333-3333-4333-8333-333333333311',
  'jumia-variant-history-probe', '{}'::jsonb, repeat('0',64), 1,
  '11111111-1111-4111-8111-111111111201'
);
INSERT INTO public.jumia_product_export_batch_items (
  batch_id, merchant_id, source_product_id, source_variant_id, product_id, variant_id,
  source_version, parent_sku, seller_sku, jumia_category_code, mapping_intent
) VALUES (
  '66666666-6666-4666-8666-666666666611', '22222222-2222-4222-8222-222222222211',
  '44444444-4444-4444-8444-444444444411', '99999999-9999-4999-8999-999999999411',
  '44444444-4444-4444-8444-444444444411', '99999999-9999-4999-8999-999999999411',
  repeat('0',64), 'BATCH-1', 'BATCH-1-VARIANT-HISTORY', '1900', '{}'::jsonb
);
DO $integration_reparent_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    UPDATE public.marketplace_integrations
    SET merchant_id = '22222222-2222-4222-8222-222222222212'
    WHERE id = '55555555-5555-4555-8555-555555555511';
    RAISE EXCEPTION 'integration-reparent-probe-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'integration-reparent-probe-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_integration_reparent_rejected', v_rejected::text, true);
END;
$integration_reparent_probe$;
SELECT is(current_setting('test.jumia_integration_reparent_rejected'), 'true',
  'a referenced integration cannot be reassigned to another merchant');
DO $product_reparent_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    UPDATE public.products
    SET merchant_id = '22222222-2222-4222-8222-222222222212'
    WHERE id = '44444444-4444-4444-8444-444444444411';
    RAISE EXCEPTION 'product-reparent-probe-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'product-reparent-probe-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_product_reparent_rejected', v_rejected::text, true);
END;
$product_reparent_probe$;
SELECT is(current_setting('test.jumia_product_reparent_rejected'), 'true',
  'a referenced product cannot be reassigned to another merchant');
DO $variant_reparent_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    UPDATE public.product_variants
    SET product_id = '44444444-4444-4444-8444-444444444421',
        merchant_id = '22222222-2222-4222-8222-222222222212'
    WHERE id = '99999999-9999-4999-8999-999999999411';
    RAISE EXCEPTION 'variant-reparent-probe-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'variant-reparent-probe-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_variant_reparent_rejected', v_rejected::text, true);
END;
$variant_reparent_probe$;
SELECT is(current_setting('test.jumia_variant_reparent_rejected'), 'true',
  'a referenced variant cannot be detached from its source product or merchant');
DO $scope_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.jumia_product_export_batches (
      merchant_id, integration_id, jumia_shop_id, business_client_code, country_code,
      selection_id, source_category_id, idempotency_key, request_contract,
      request_fingerprint, total_items, created_by
    ) VALUES (
      '22222222-2222-4222-8222-222222222211', '55555555-5555-4555-8555-555555555512',
      'shop-other-ng', 'business-client-other', 'NG', current_setting('test.jumia_batch_selection')::uuid,
      '33333333-3333-4333-8333-333333333311', 'invalid-integration-tenant-link', '{}', repeat('0',64),
      1, '11111111-1111-4111-8111-111111111201'
    );
    RAISE EXCEPTION 'tenant-link-probe-insert-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'tenant-link-probe-insert-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_integration_tenant_link_rejected', v_rejected::text, true);
END;
$scope_probe$;
SELECT is(current_setting('test.jumia_integration_tenant_link_rejected'), 'true',
  'batch inserts cannot bind another merchant integration');
SELECT set_config('test.jumia_batch_probe_id', :'partial_batch_id', true);
DO $feed_scope_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.jumia_product_export_batch_feeds (
      batch_id, merchant_id, business_client_code, jumia_category_code, chunk_index
    ) VALUES (
      current_setting('test.jumia_batch_probe_id')::uuid,
      '22222222-2222-4222-8222-222222222211', 'wrong-client', '1900', 99
    );
    RAISE EXCEPTION 'feed-scope-probe-insert-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'feed-scope-probe-insert-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_feed_destination_rejected', v_rejected::text, true);
END;
$feed_scope_probe$;
SELECT is(current_setting('test.jumia_feed_destination_rejected'), 'true',
  'later feed groups inherit the immutable batch business-client identity');
DO $scope_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.jumia_product_export_batch_items (
      batch_id, merchant_id, source_product_id, product_id, source_version,
      parent_sku, seller_sku, jumia_category_code, mapping_intent
    ) VALUES (
      current_setting('test.jumia_batch_probe_id')::uuid, '22222222-2222-4222-8222-222222222211',
      '44444444-4444-4444-8444-444444444421', '44444444-4444-4444-8444-444444444421',
      repeat('0',64), 'OTHER-1', 'OTHER-TENANT-SKU', '1900', '{}'::jsonb
    );
    RAISE EXCEPTION 'tenant-link-probe-insert-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'tenant-link-probe-insert-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_product_tenant_link_rejected', v_rejected::text, true);
END;
$scope_probe$;
SELECT is(current_setting('test.jumia_product_tenant_link_rejected'), 'true',
  'batch item live product link cannot cross merchants');
DO $scope_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.jumia_product_export_batch_items (
      batch_id, merchant_id, source_product_id, source_variant_id, product_id, variant_id,
      source_version, parent_sku, seller_sku, jumia_category_code, mapping_intent
    ) VALUES (
      current_setting('test.jumia_batch_probe_id')::uuid, '22222222-2222-4222-8222-222222222211',
      '44444444-4444-4444-8444-444444444411', '99999999-9999-4999-8999-999999999421',
      '44444444-4444-4444-8444-444444444411', '99999999-9999-4999-8999-999999999421',
      repeat('0',64), 'BATCH-1', 'CROSS-TENANT-VARIANT', '1900', '{}'::jsonb
    );
    RAISE EXCEPTION 'tenant-link-probe-insert-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'tenant-link-probe-insert-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_variant_tenant_link_rejected', v_rejected::text, true);
END;
$scope_probe$;
SELECT is(current_setting('test.jumia_variant_tenant_link_rejected'), 'true',
  'batch item live variant must belong to both its source product and merchant');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111203"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111203', true);
SELECT is(public.check_staff_permission(
  '11111111-1111-4111-8111-111111111203',
  '22222222-2222-4222-8222-222222222211', 'integrations', 'manage'), false,
  'view-only staff do not receive integration management authority');
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
      '{idempotencyKey}', '"jumia-viewer-denied"'::jsonb)
  )$$,
  '42501', 'Not authorized to manage Jumia export intent',
  'view-only staff cannot create a batch intent'
);
SELECT throws_ok(
  format('SELECT * FROM public.cancel_jumia_product_export_batch(%L::uuid, %L::uuid)',
    '22222222-2222-4222-8222-222222222211', :'partial_batch_id'),
  '42501', 'Jumia batch not found',
  'view-only staff cannot cancel a batch'
);
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batches
  WHERE id = :'partial_batch_id'::uuid), 0,
  'view-only staff cannot read cached batch history');
RESET ROLE;
SELECT is((SELECT status FROM public.jumia_product_export_batches WHERE id = :'partial_batch_id'::uuid),
  'preflight', 'view-only cancellation leaves the batch unchanged');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111204"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111204', true);
SELECT batch_id AS manager_batch_id
FROM public.create_jumia_product_export_batch_intent(jsonb_set(
  current_setting('test.jumia_batch_intent')::jsonb,
  '{idempotencyKey}', '"jumia-manager-created-key"'::jsonb))
\gset
RESET ROLE;
SELECT is((SELECT created_by FROM public.jumia_product_export_batches
  WHERE id = :'manager_batch_id'::uuid), '11111111-1111-4111-8111-111111111204'::uuid,
  'staff with scoped integration management may create their merchant intent');
RESET ROLE;
DELETE FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111204';
SELECT is((SELECT created_by FROM public.jumia_product_export_batches
  WHERE id = :'manager_batch_id'::uuid), NULL::uuid,
  'deleting an intent creator nulls attribution without blocking durable batch history');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111201"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111201', true);

SELECT status AS replay_status, replayed AS was_replayed
FROM public.create_jumia_product_export_batch_intent(current_setting('test.jumia_batch_intent')::jsonb)
\gset
SELECT is(:'was_replayed'::boolean, true, 'equivalent key returns the original intent before mutable checks');
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    current_setting('test.jumia_batch_intent')::jsonb ||
      '{"jumiaEnvironment":"production"}'::jsonb
  )$$,
  '22023', 'Jumia runtime environment is not part of the intent contract',
  'direct callers cannot choose a runtime environment for a future worker'
);
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(
      jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
        '{idempotencyKey}', '"jumia-wrong-client-key"'::jsonb),
      '{businessClientCode}', '"wrong-client"'::jsonb)
  )$$,
  '55000', 'Jumia integration destination unavailable',
  'business client input is only an expected value and must match the locked connection'
);
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
      '{items,0,sellerSku}', '"DIFFERENT-SKU"'::jsonb)
  )$$,
  '23505', 'Jumia idempotency key conflicts with an existing request',
  'same idempotency key with a different normalized contract fails'
);
SELECT throws_ok(
  format('SELECT * FROM public.cancel_jumia_product_export_batch(%L::uuid, %L::uuid)',
    '22222222-2222-4222-8222-222222222211', :'other_store_batch_id'),
  '42501', 'Jumia batch not found',
  'staff authorized for two stores cannot cancel B using A as the merchant context'
);
SELECT is((SELECT status FROM public.jumia_product_export_batches WHERE id = :'other_store_batch_id'::uuid),
  'preflight', 'wrong-store cancellation leaves B unchanged');
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
      '{productIds}', (SELECT jsonb_agg('44444444-4444-4444-8444-444444444411'::text)
        FROM generate_series(1, 501)))
  )$$,
  '22023', 'Jumia export intent exceeds bounded request limits',
  'direct intent calls reject excessive product arrays before expensive validation'
);

RESET ROLE;
