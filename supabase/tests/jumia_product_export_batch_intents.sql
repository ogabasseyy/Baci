-- Disposable chronological-replay contract for inert Jumia export intents.
-- No provider calls or hosted data are involved.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
\ir pgtap_public_execute.sql
SET LOCAL search_path = public, extensions;
SELECT plan(91);

SELECT ok(
  pg_catalog.to_regclass('public.jumia_product_export_batches') IS NOT NULL
  AND pg_catalog.to_regclass('public.jumia_product_export_batch_items') IS NOT NULL
  AND pg_catalog.to_regclass('public.jumia_product_export_batch_feeds') IS NOT NULL,
  'durable batch, item, and feed contracts exist'
);

SELECT ok(
  pg_catalog.to_regprocedure('public.create_jumia_product_export_batch_intent(jsonb)') IS NOT NULL,
  'authenticated callers have a protected intent/replay entry point'
);
SELECT ok(NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_attribute AS attribute
  WHERE attribute.attrelid = 'public.jumia_product_export_batches'::regclass
    AND attribute.attname = 'jumia_environment' AND NOT attribute.attisdropped
), 'runtime environment is not caller-provided or persisted as database authority');
SELECT ok(EXISTS (
  SELECT 1 FROM pg_catalog.pg_constraint AS constraint_row
  WHERE constraint_row.conrelid = 'public.jumia_product_export_batch_items'::regclass
    AND constraint_row.conname = 'jumia_product_export_batch_items_feed_fk'
    AND pg_catalog.pg_get_constraintdef(constraint_row.oid) LIKE
      'FOREIGN KEY (batch_feed_id, batch_id, merchant_id, jumia_category_code) REFERENCES jumia_product_export_batch_feeds(id, batch_id, merchant_id, jumia_category_code)%'
), 'feed links are constrained to their exact batch, merchant, and category');

SELECT ok(
  pg_catalog.to_regprocedure('public.cancel_jumia_product_export_batch(uuid,uuid)') IS NOT NULL
  AND pg_catalog.to_regprocedure('public.cancel_unsent_jumia_product_export_batch_items(uuid,uuid)') IS NOT NULL,
  'whole-batch and cancel-unsent transitions have distinct protected entry points'
);

SELECT ok(
  NOT has_table_privilege('authenticated', 'public.jumia_product_export_batches', 'INSERT,UPDATE,DELETE,TRUNCATE')
  AND NOT has_table_privilege('authenticated', 'public.jumia_product_export_batch_items', 'INSERT,UPDATE,DELETE,TRUNCATE')
  AND NOT has_table_privilege('authenticated', 'public.jumia_product_export_batch_feeds', 'INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated callers have no generic batch lifecycle DML'
);

SELECT ok(
  NOT EXISTS (SELECT 1 FROM (VALUES
    ('jumia_product_export_batches', ARRAY['id','status','total_items','cancelled_items','business_client_code','country_code','integration_id','created_at','updated_at','merchant_id']),
    ('jumia_product_export_batch_items', ARRAY['id','source_product_id','source_variant_id','batch_feed_id','submission_status','duplicate_check_status','created_at','merchant_id','batch_id']),
    ('jumia_product_export_batch_feeds', ARRAY['id','feed_id','status','chunk_index','created_at','merchant_id','batch_id'])
  ) AS allowed(relation, columns)
  JOIN pg_catalog.pg_attribute a ON a.attrelid = ('public.' || allowed.relation)::regclass
    AND a.attnum > 0 AND NOT a.attisdropped
  WHERE has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')
    IS DISTINCT FROM (a.attname::text = ANY(allowed.columns))),
  'direct SELECT grants expose only history projections and pagination keys'
);

SELECT ok(
  has_function_privilege('authenticated', 'public.create_jumia_product_export_batch_intent(jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.cancel_jumia_product_export_batch(uuid,uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.cancel_unsent_jumia_product_export_batch_items(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.create_jumia_product_export_batch_intent(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.cancel_jumia_product_export_batch(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.cancel_unsent_jumia_product_export_batch_items(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.create_jumia_product_export_batch_intent(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.cancel_jumia_product_export_batch(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.cancel_unsent_jumia_product_export_batch_items(uuid,uuid)', 'EXECUTE'),
  'only authenticated callers can execute the guarded intent and cancellation RPCs'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'private.prevent_jumia_export_batch_identity_rewrite()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.prevent_jumia_export_batch_item_identity_rewrite()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.prevent_jumia_export_batch_feed_identity_rewrite()', 'EXECUTE'),
  'private immutability trigger functions are not callable by authenticated clients'
);

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  ('11111111-1111-4111-8111-111111111201', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jumia-batch-owner@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('11111111-1111-4111-8111-111111111202', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jumia-batch-other@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('11111111-1111-4111-8111-111111111203', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jumia-batch-viewer@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('11111111-1111-4111-8111-111111111204', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'jumia-batch-manager@example.test', 'test', now(), now(), now(), '{}', '{}');
INSERT INTO public.merchants (
  id, user_id, email, business_name, slug, plan_tier, premium_features
) VALUES
  ('22222222-2222-4222-8222-222222222211', '11111111-1111-4111-8111-111111111201', 'jumia-batch-owner@example.test', 'Batch Merchant', 'jumia-batch-merchant', 'pro', '[]'),
  ('22222222-2222-4222-8222-222222222212', '11111111-1111-4111-8111-111111111202', 'jumia-batch-other@example.test', 'Other Batch Merchant', 'jumia-batch-other', 'pro', '[]');
INSERT INTO public.categories (id, merchant_id, name, slug, is_active) VALUES
  ('33333333-3333-4333-8333-333333333311', '22222222-2222-4222-8222-222222222211', 'Gaming', 'batch-gaming', true),
  ('33333333-3333-4333-8333-333333333312', '22222222-2222-4222-8222-222222222212', 'Gaming', 'batch-other-gaming', true);
INSERT INTO public.products (
  id, merchant_id, name, description, price, status, sku, stock,
  stock_quantity, manage_stock, has_variants, category, category_id, images
) VALUES
  ('44444444-4444-4444-8444-444444444411', '22222222-2222-4222-8222-222222222211', 'Batch controller', 'Controller', 12000, 'active', 'BATCH-1', 5, 5, true, false, 'Gaming', '33333333-3333-4333-8333-333333333311', '[]'::jsonb),
  ('44444444-4444-4444-8444-444444444412', '22222222-2222-4222-8222-222222222211', 'Batch headset', 'Headset', 22000, 'active', 'BATCH-2', 7, 7, true, false, 'Gaming', '33333333-3333-4333-8333-333333333311', '[]'::jsonb),
  ('44444444-4444-4444-8444-444444444421', '22222222-2222-4222-8222-222222222212', 'Other controller', 'Controller', 14000, 'active', 'OTHER-1', 5, 5, true, false, 'Gaming', '33333333-3333-4333-8333-333333333312', '[]'::jsonb);
INSERT INTO public.marketplace_integrations (
  id, merchant_id, platform, shop_id, marketplace_key, country_code, is_active
) VALUES (
  '55555555-5555-4555-8555-555555555511', '22222222-2222-4222-8222-222222222211',
  'jumia', 'shop-batch-ng', 'business-client-batch', 'NG', true
), (
  '55555555-5555-4555-8555-555555555512', '22222222-2222-4222-8222-222222222212',
  'jumia', 'shop-other-ng', 'business-client-other', 'NG', true
);
INSERT INTO public.staff_members (merchant_id, user_id, email, role, permissions, status, accepted_at)
VALUES
  ('22222222-2222-4222-8222-222222222212', '11111111-1111-4111-8111-111111111201',
    'jumia-batch-owner-staff@example.test', 'sales_rep', '{"integrations":{"manage":true}}', 'active', now()),
  ('22222222-2222-4222-8222-222222222211', '11111111-1111-4111-8111-111111111203',
    'jumia-batch-viewer@example.test', 'sales_rep', '{"integrations":{"view":true}}', 'active', now()),
  ('22222222-2222-4222-8222-222222222211', '11111111-1111-4111-8111-111111111204',
    'jumia-batch-manager@example.test', 'sales_rep', '{"integrations":{"manage":true}}', 'active', now());
INSERT INTO public.product_variants (id, product_id, merchant_id, attributes, sku, stock_quantity)
VALUES ('99999999-9999-4999-8999-999999999421', '44444444-4444-4444-8444-444444444421',
  '22222222-2222-4222-8222-222222222212', '{"color":"Black"}', 'OTHER-1-BLACK', 5),
 ('99999999-9999-4999-8999-999999999411', '44444444-4444-4444-8444-444444444411',
  '22222222-2222-4222-8222-222222222211', '{"color":"Black"}', 'BATCH-1-BLACK', 5);

SELECT set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', '11111111-1111-4111-8111-111111111201'
)::text, true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111201', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SET LOCAL ROLE authenticated;
SELECT ok(public.check_staff_permission(
  '11111111-1111-4111-8111-111111111201',
  '22222222-2222-4222-8222-222222222212', 'integrations', 'manage'),
  'owner is independently authorized for a second store through staff membership');
SELECT is((SELECT count(*)::integer FROM public.merchants
  WHERE user_id = '11111111-1111-4111-8111-111111111201'), 1,
  'test caller owns store A and has separate staff authorization for store B');
SELECT set_config('test.jumia_other_selection', selection_id::text, true)
FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222212',
  '33333333-3333-4333-8333-333333333312'
);
SELECT set_config('test.jumia_other_intent', jsonb_build_object(
  'merchantId', '22222222-2222-4222-8222-222222222212',
  'integrationId', '55555555-5555-4555-8555-555555555512',
  'businessClientCode', 'business-client-other',
  'idempotencyKey', 'jumia-other-store-key',
  'selectionId', current_setting('test.jumia_other_selection'),
  'sourceCategoryId', '33333333-3333-4333-8333-333333333312',
  'productIds', jsonb_build_array('44444444-4444-4444-8444-444444444421'),
  'sourceVersions', (SELECT jsonb_agg(jsonb_build_object('productId', item.product_id, 'sourceVersion', item.source_version)
    ORDER BY item.product_id) FROM public.jumia_product_export_selection_items AS item
    WHERE item.selection_id = current_setting('test.jumia_other_selection')::uuid),
  'items', jsonb_build_array(jsonb_build_object('productId', '44444444-4444-4444-8444-444444444421',
    'variantId', NULL, 'parentSku', 'OTHER-1', 'sellerSku', 'OTHER-1',
    'jumiaCategoryCode', '1900', 'mappingIntent', '{}'::jsonb))
)::text, true);
SELECT batch_id AS other_store_batch_id
FROM public.create_jumia_product_export_batch_intent(current_setting('test.jumia_other_intent')::jsonb)
\gset
SELECT set_config('test.jumia_batch_selection', selection_id::text, true)
FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222211',
  '33333333-3333-4333-8333-333333333311'
);

SELECT set_config('test.jumia_batch_intent', jsonb_build_object(
  'merchantId', '22222222-2222-4222-8222-222222222211',
  'integrationId', '55555555-5555-4555-8555-555555555511',
  'businessClientCode', 'business-client-batch',
  'idempotencyKey', 'jumia-partial-key-1',
  'selectionId', current_setting('test.jumia_batch_selection'),
  'sourceCategoryId', '33333333-3333-4333-8333-333333333311',
  'productIds', jsonb_build_array('44444444-4444-4444-8444-444444444411', '44444444-4444-4444-8444-444444444412'),
  'sourceVersions', (
    SELECT jsonb_agg(jsonb_build_object('productId', item.product_id, 'sourceVersion', item.source_version) ORDER BY item.product_id)
    FROM public.jumia_product_export_selection_items AS item
    WHERE item.selection_id = current_setting('test.jumia_batch_selection')::uuid
  ),
  'items', jsonb_build_array(
    jsonb_build_object('productId', '44444444-4444-4444-8444-444444444411', 'variantId', NULL,
      'parentSku', 'BATCH-1', 'sellerSku', 'BATCH-1', 'jumiaCategoryCode', '1900', 'mappingIntent', '{}'::jsonb),
    jsonb_build_object('productId', '44444444-4444-4444-8444-444444444412', 'variantId', NULL,
      'parentSku', 'BATCH-2', 'sellerSku', 'BATCH-2', 'jumiaCategoryCode', '1900', 'mappingIntent', '{}'::jsonb)
  )
 )::text, true);
RESET ROLE;
UPDATE public.marketplace_integrations
SET shop_id = 'oauth', marketplace_key = 'business-client-batch'
WHERE id = '55555555-5555-4555-8555-555555555511';
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
      '{idempotencyKey}', '"jumia-sentinel-destination"'::jsonb)
  )$$,
  '55000', 'Jumia integration destination unavailable',
  'new intents reject the actual legacy oauth shop sentinel with a valid expected client'
);
RESET ROLE;
UPDATE public.marketplace_integrations
SET shop_id = 'shop-batch-ng', marketplace_key = 'default'
WHERE id = '55555555-5555-4555-8555-555555555511';
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
      '{businessClientCode}', '"default"'::jsonb),
      '{idempotencyKey}', '"jumia-sentinel-client"'::jsonb)
  )$$,
  '55000', 'Jumia integration destination unavailable',
  'new intents reject a client sentinel when caller expectation matches integration metadata'
);
RESET ROLE;
UPDATE public.marketplace_integrations
SET shop_id = 'shop-batch-ng', marketplace_key = 'business-client-batch'
WHERE id = '55555555-5555-4555-8555-555555555511';
SET LOCAL ROLE authenticated;
SELECT batch_id AS partial_batch_id, status AS partial_batch_status,
       total_items AS partial_batch_total, replayed AS partial_batch_replayed
FROM public.create_jumia_product_export_batch_intent(current_setting('test.jumia_batch_intent')::jsonb)
\gset
SELECT is(:'partial_batch_status'::text, 'preflight', 'new intent starts in preflight');
SELECT is(:'partial_batch_total'::integer, 2, 'batch item count reflects both immutable SKU rows');
SELECT is(:'partial_batch_replayed'::boolean, false, 'first intent response is not marked replayed');
SELECT is((SELECT replayed FROM public.create_jumia_product_export_batch_intent(jsonb_set(
  current_setting('test.jumia_batch_intent')::jsonb, '{idempotencyKey}', '"123456789"'))), false,
  'a JSON string containing digits is a valid fresh idempotency key');
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(jsonb_set(
  current_setting('test.jumia_batch_intent')::jsonb, '{idempotencyKey}', '123456789'))$$,
  '22023', 'Invalid Jumia export intent contract', 'a JSON number cannot replay the identical-looking string key');
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batch_feeds
  WHERE batch_id = :'partial_batch_id'::uuid), 0, 'accepted intent creates zero feeds');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'partial_batch_id'::uuid AND source_product_id = '44444444-4444-4444-8444-444444444411'),
  'authenticated owners read scoped item history');
SELECT throws_ok('SELECT request_contract FROM public.jumia_product_export_batches',
  '42501', 'permission denied for table jumia_product_export_batches', 'request contracts are not API-readable');
SELECT throws_ok('SELECT mapping_intent FROM public.jumia_product_export_batch_items',
  '42501', 'permission denied for table jumia_product_export_batch_items', 'mapping intents are not API-readable');
SELECT throws_ok('SELECT outbound_payload_digest FROM public.jumia_product_export_batch_feeds',
  '42501', 'permission denied for table jumia_product_export_batch_feeds', 'attempt digests are not API-readable');
SELECT is((SELECT replayed FROM public.create_jumia_product_export_batch_intent(
  jsonb_set(current_setting('test.jumia_batch_intent')::jsonb #- '{items,0,variantId}',
    '{items,0,displayOnly}', '"ignored"'))), true,
  'omitted and JSON-null variants plus non-contract display fields replay equivalently');
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(jsonb_set(
  current_setting('test.jumia_batch_intent')::jsonb, '{items,0,variantId}', '"null"'))$$,
  '22023', 'Invalid Jumia item contract', 'the literal string null is not a nullable variant UUID');
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(jsonb_set(
  current_setting('test.jumia_batch_intent')::jsonb, '{items,0,sellerSku}', '123'))$$,
  '22023', 'Invalid Jumia item contract', 'wrong scalar types cannot become SKU strings');
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(jsonb_set(
  current_setting('test.jumia_batch_intent')::jsonb, '{items,0,mappingIntent}', '[]'))$$,
  '22023', 'Invalid Jumia item contract', 'mappingIntent must be a JSON object');
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(jsonb_set(
  current_setting('test.jumia_batch_intent')::jsonb, '{items,0,mappingIntent}', '{"choice":true}'))$$,
  '23505', 'Jumia idempotency key conflicts with an existing request', 'a different mapping object is a different request');
RESET ROLE;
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
INSERT INTO public.jumia_product_export_batch_feeds (
  batch_id, merchant_id, business_client_code, jumia_category_code, chunk_index
) VALUES
  (:'partial_batch_id'::uuid, '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 0),
  (:'partial_batch_id'::uuid, '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 1);
UPDATE public.jumia_product_export_batch_feeds
SET status = 'submission_unknown', feed_id = 'feed-intent-unknown',
    first_submission_attempt_at = statement_timestamp()
WHERE batch_id = :'partial_batch_id'::uuid AND chunk_index = 0;
UPDATE public.jumia_product_export_batch_items AS item
SET batch_feed_id = feed.id, submission_status = 'submission_unknown'
FROM public.jumia_product_export_batch_feeds AS feed
WHERE item.batch_id = :'partial_batch_id'::uuid AND item.seller_sku = 'BATCH-1'
  AND feed.batch_id = item.batch_id AND feed.chunk_index = 0;
UPDATE public.jumia_product_export_batch_items AS item
SET batch_feed_id = feed.id, preflight_claim_token = gen_random_uuid(),
    preflight_claim_deadline = statement_timestamp() + interval '1 minute'
FROM public.jumia_product_export_batch_feeds AS feed
WHERE item.batch_id = :'partial_batch_id'::uuid AND item.seller_sku = 'BATCH-2'
  AND feed.batch_id = item.batch_id AND feed.chunk_index = 1;
SELECT set_config('test.jumia_batch_probe_feed', feed.id::text, true)
FROM public.jumia_product_export_batch_feeds AS feed
WHERE feed.batch_id = :'partial_batch_id'::uuid AND feed.chunk_index = 0;
DO $category_scope_probe$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    INSERT INTO public.jumia_product_export_batch_items (
      batch_id, merchant_id, batch_feed_id, source_product_id, product_id,
      source_version, parent_sku, seller_sku, jumia_category_code, mapping_intent
    ) VALUES (
      current_setting('test.jumia_batch_probe_id')::uuid,
      '22222222-2222-4222-8222-222222222211',
      current_setting('test.jumia_batch_probe_feed')::uuid,
      '44444444-4444-4444-8444-444444444411', '44444444-4444-4444-8444-444444444411',
      repeat('0',64), 'BATCH-1', 'BATCH-CATEGORY-MISMATCH', '1901', '{}'::jsonb
    );
    RAISE EXCEPTION 'category-scope-probe-insert-succeeded';
  EXCEPTION
    WHEN SQLSTATE '23503' THEN v_rejected := true;
    WHEN OTHERS THEN
      IF SQLERRM <> 'category-scope-probe-insert-succeeded' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.jumia_item_feed_category_rejected', v_rejected::text, true);
END;
$category_scope_probe$;
SELECT is(current_setting('test.jumia_item_feed_category_rejected'), 'true',
  'a batch item cannot attach to a feed for a different marketplace category');
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  format('SELECT * FROM public.cancel_jumia_product_export_batch(%L::uuid, %L::uuid)',
    '22222222-2222-4222-8222-222222222211', :'partial_batch_id'),
  '55000', 'Jumia batch has attempted or received feed evidence; use cancel-unsent',
  'whole-batch cancellation rejects unknown or attempted feeds'
);
SELECT status AS unsent_cancel_status, cancelled_items AS unsent_cancel_count
FROM public.cancel_unsent_jumia_product_export_batch_items(
  '22222222-2222-4222-8222-222222222211', :'partial_batch_id'::uuid)
\gset
SELECT is(:'unsent_cancel_status'::text, 'submission_unknown', 'partial cancel retains the unknown batch state');
SELECT is(:'unsent_cancel_count'::integer, 1, 'partial cancel affects only the never-attempted feed group');
RESET ROLE;
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds
  WHERE batch_id = :'partial_batch_id'::uuid AND chunk_index = 0
    AND status = 'submission_unknown' AND feed_id = 'feed-intent-unknown'
    AND first_submission_attempt_at IS NOT NULL),
  'attempted feed receipt and attempt evidence remain intact');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'partial_batch_id'::uuid AND seller_sku = 'BATCH-2'
    AND submission_status = 'cancelled' AND preflight_claim_token IS NULL
    AND preflight_claim_generation = 1),
  'unsent group cancellation fences stale preflight claims');
SET LOCAL ROLE authenticated;
SELECT status AS repeated_unsent_status, cancelled_items AS repeated_unsent_count
FROM public.cancel_unsent_jumia_product_export_batch_items(
  '22222222-2222-4222-8222-222222222211', :'partial_batch_id'::uuid)
\gset
SELECT is(:'repeated_unsent_status'::text, 'submission_unknown', 'repeated partial cancel preserves the unknown state');
SELECT is(:'repeated_unsent_count'::integer, 1, 'repeated partial cancel returns the cumulative cancelled item total');
SELECT is((SELECT cancelled_items FROM public.jumia_product_export_batches
  WHERE id = :'partial_batch_id'::uuid), 1,
  'partial cancellation stores the same cumulative cancelled item total it returns');
SELECT batch_id AS untouched_batch_id
FROM public.create_jumia_product_export_batch_intent(
  jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
    '{idempotencyKey}', '"jumia-whole-key-2"'::jsonb)
)
\gset
SELECT status AS untouched_cancel_status, cancelled_items AS untouched_cancel_count
FROM public.cancel_jumia_product_export_batch(
  '22222222-2222-4222-8222-222222222211', :'untouched_batch_id'::uuid)
\gset
SELECT is(:'untouched_cancel_status'::text, 'cancelled', 'whole-batch cancellation succeeds before any feed attempt');
SELECT is(:'untouched_cancel_count'::integer, 2, 'whole-batch cancellation counts every untouched item');
SELECT cancelled_items AS repeated_whole_cancel_count
FROM public.cancel_jumia_product_export_batch(
  '22222222-2222-4222-8222-222222222211', :'untouched_batch_id'::uuid)
\gset
SELECT is(:'repeated_whole_cancel_count'::integer, 2,
  'repeated whole cancellation preserves the cumulative cancelled item total');
SELECT is((SELECT cancelled_items FROM public.jumia_product_export_batches
  WHERE id = :'untouched_batch_id'::uuid), 2,
  'whole cancellation stores the same cumulative cancelled item total it returns');
SELECT batch_id AS deactivation_batch_id
FROM public.create_jumia_product_export_batch_intent(
  jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
    '{idempotencyKey}', '"jumia-deactivation-key-3"'::jsonb)
)
\gset
RESET ROLE;
INSERT INTO public.jumia_product_export_batch_feeds (
  batch_id, merchant_id, business_client_code, jumia_category_code, chunk_index
) VALUES
  (:'deactivation_batch_id'::uuid, '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 0),
  (:'deactivation_batch_id'::uuid, '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 1),
  (:'deactivation_batch_id'::uuid, '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 2),
  (:'deactivation_batch_id'::uuid, '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 3),
  (:'deactivation_batch_id'::uuid, '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 4);
-- Isolate the digest from receipt, timestamp and linked-item evidence.
INSERT INTO public.jumia_product_export_batch_feeds (
  batch_id, merchant_id, business_client_code, jumia_category_code, chunk_index, outbound_payload_digest
) VALUES (:'manager_batch_id', '22222222-2222-4222-8222-222222222211', 'business-client-batch', '1900', 0, repeat('a',64))
RETURNING id AS digest_only_feed
\gset
UPDATE public.jumia_product_export_batch_items SET batch_feed_id = :'digest_only_feed'
WHERE batch_id = :'manager_batch_id' AND seller_sku = 'BATCH-1';
SET LOCAL ROLE authenticated;
SELECT throws_ok(format('SELECT * FROM public.cancel_jumia_product_export_batch(%L,%L)',
  '22222222-2222-4222-8222-222222222211', :'manager_batch_id'),
  '55000', 'Jumia batch has attempted or received feed evidence; use cancel-unsent',
  'digest alone is sufficient to refuse whole-batch cancellation');
RESET ROLE;
UPDATE public.jumia_product_export_batch_feeds SET outbound_payload_digest = repeat('d',64)
WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 4;
UPDATE public.jumia_product_export_batch_feeds SET claim_owner = 'claim-only', attempt_token = gen_random_uuid()
WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 1;
UPDATE public.jumia_product_export_batch_items AS item
SET batch_feed_id = feed.id, submission_status = 'submission_unknown'
FROM public.jumia_product_export_batch_feeds AS feed
WHERE item.batch_id = :'deactivation_batch_id'::uuid AND item.seller_sku = 'BATCH-1'
  AND feed.batch_id = item.batch_id AND feed.chunk_index = 0;
UPDATE public.jumia_product_export_batch_items AS item
SET batch_feed_id = feed.id
FROM public.jumia_product_export_batch_feeds AS feed
WHERE item.batch_id = :'deactivation_batch_id'::uuid AND item.seller_sku = 'BATCH-2'
  AND feed.batch_id = item.batch_id AND feed.chunk_index = 1;
UPDATE public.jumia_product_export_batch_feeds
SET feed_id = 'deactivation-receipt-without-attempt'
WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 2;
UPDATE public.jumia_product_export_batch_feeds
SET last_attempt_at = statement_timestamp()
WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 3;
SELECT throws_ok(format('UPDATE public.jumia_product_export_batch_feeds SET last_attempt_at=NULL WHERE batch_id=%L AND chunk_index=3', :'deactivation_batch_id'),
  '55000', 'Jumia feed identity and attempt evidence are immutable', 'last attempt cannot be cleared');
SELECT throws_ok(format('UPDATE public.jumia_product_export_batch_feeds SET last_attempt_at=last_attempt_at-interval ''1 second'' WHERE batch_id=%L AND chunk_index=3', :'deactivation_batch_id'),
  '55000', 'Jumia feed identity and attempt evidence are immutable', 'last attempt cannot move backward');
SET LOCAL ROLE authenticated;
SELECT status AS evidence_cancel_status, cancelled_items AS evidence_cancel_count
FROM public.cancel_unsent_jumia_product_export_batch_items(
  '22222222-2222-4222-8222-222222222211', :'deactivation_batch_id'::uuid)
\gset
SELECT is(:'evidence_cancel_status'::text, 'submission_unknown',
  'cancel-unsent preserves linked unknown work in its feed group');
SELECT is(:'evidence_cancel_count'::integer, 1,
  'cancel-unsent counts only the entirely untouched group');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
  JOIN public.jumia_product_export_batch_items AS item
    ON item.batch_feed_id = feed.id AND item.batch_id = feed.batch_id AND item.merchant_id = feed.merchant_id
  WHERE feed.batch_id = :'deactivation_batch_id'::uuid AND feed.chunk_index = 0
    AND feed.status = 'queued' AND item.submission_status = 'submission_unknown'),
  'linked unknown item prevents cancellation of its otherwise queued feed group');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds
  WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 2
    AND status = 'queued' AND feed_id = 'deactivation-receipt-without-attempt'),
  'receipt evidence prevents cancellation even with queued feed status');
SELECT is((SELECT status FROM public.jumia_product_export_batch_feeds
  WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 4), 'queued',
  'digest-only attempt evidence prevents cancelling an otherwise unmarked feed');
SELECT is((SELECT status FROM public.jumia_product_export_batch_feeds
  WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 1), 'cancelled',
  'claim-only feed with no attempt evidence is still cancellable');
RESET ROLE;
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds
  WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 3
    AND status = 'queued' AND feed_id IS NULL AND first_submission_attempt_at IS NULL
    AND last_attempt_at IS NOT NULL),
  'last-attempt evidence prevents cancellation even without first-attempt or receipt evidence');
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  format('SELECT * FROM public.cancel_jumia_product_export_batch(%L::uuid, %L::uuid)',
    '22222222-2222-4222-8222-222222222211', :'deactivation_batch_id'),
  '55000', 'Jumia batch has attempted or received feed evidence; use cancel-unsent',
  'whole cancellation rejects linked unknown, receipt, and last-attempt evidence'
);
SELECT batch_id AS ungrouped_batch_id
FROM public.create_jumia_product_export_batch_intent(
  jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
    '{idempotencyKey}', '"jumia-ungrouped-evidence-4"'::jsonb)
)
\gset
RESET ROLE;
UPDATE public.jumia_product_export_batch_items
SET batch_feed_id = NULL, submission_status = 'processing'
WHERE batch_id = :'ungrouped_batch_id'::uuid AND seller_sku = 'BATCH-1';
SET LOCAL ROLE authenticated;
SELECT status AS ungrouped_cancel_status, cancelled_items AS ungrouped_cancelled
FROM public.cancel_unsent_jumia_product_export_batch_items(
  '22222222-2222-4222-8222-222222222211', :'ungrouped_batch_id'::uuid)
\gset
SELECT is(:'ungrouped_cancel_status'::text, 'partial',
  'ungrouped processing item evidence derives partial state during cancel-unsent');
SELECT is(:'ungrouped_cancelled'::integer, 1,
  'cancel-unsent cancels only the queued item beside ungrouped attempted work');
RESET ROLE;
UPDATE public.jumia_product_export_batch_items
SET submission_status = 'queued'
WHERE batch_id = :'ungrouped_batch_id'::uuid AND seller_sku = 'BATCH-2';
UPDATE public.jumia_product_export_batches
SET status = 'queued', cancelled_items = 0
WHERE id = :'ungrouped_batch_id'::uuid;
UPDATE public.products SET sku = 'BATCH-1-CHANGED'
WHERE id = '44444444-4444-4444-8444-444444444411';
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
      '{idempotencyKey}', '"jumia-stale-key-1"'::jsonb)
  )$$,
  '22023', 'Jumia selection source is stale or out of scope',
  'new intent fails closed when current canonical source changed'
);
RESET ROLE;
UPDATE public.marketplace_integrations SET is_active = false, marketplace_key = 'changed-client'
WHERE id = '55555555-5555-4555-8555-555555555511';
SELECT is((SELECT status FROM public.jumia_product_export_batches
  WHERE id = :'deactivation_batch_id'::uuid), 'submission_unknown',
  'integration deactivation preserves unknown groups');
SELECT ok(EXISTS (SELECT FROM public.jumia_product_export_batch_feeds f
  JOIN public.jumia_product_export_batch_items i ON i.batch_feed_id = f.id
  WHERE f.id = :'digest_only_feed' AND f.status = 'queued' AND i.submission_status = 'queued'
    AND f.outbound_payload_digest = repeat('a',64)),
  'deactivation preserves a linked digest-only group that has no other attempt evidence');
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'deactivation_batch_id'::uuid AND submission_status = 'cancelled'), 1,
  'integration deactivation preserves prior cumulative cancellation count');
SELECT is((SELECT status FROM public.jumia_product_export_batches
  WHERE id = :'ungrouped_batch_id'::uuid), 'partial',
  'deactivation derives partial state from ungrouped processing evidence');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
  JOIN public.jumia_product_export_batch_items AS item
    ON item.batch_feed_id = feed.id AND item.batch_id = feed.batch_id AND item.merchant_id = feed.merchant_id
  WHERE feed.batch_id = :'deactivation_batch_id'::uuid AND feed.chunk_index = 0
    AND feed.status = 'queued' AND item.submission_status = 'submission_unknown'),
  'deactivation uses the same linked-item evidence fence as user cancellation');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds
  WHERE batch_id = :'deactivation_batch_id'::uuid AND chunk_index = 3
    AND status = 'queued' AND last_attempt_at IS NOT NULL),
  'deactivation preserves last-attempt-only feed evidence');
UPDATE public.marketplace_integrations SET is_active = true
WHERE id = '55555555-5555-4555-8555-555555555511';
SELECT is((SELECT status FROM public.jumia_product_export_batches
  WHERE id = :'deactivation_batch_id'::uuid), 'submission_unknown',
  'reconnecting does not revive or erase uncertain batch work');
RESET ROLE;
UPDATE public.marketplace_integrations SET marketplace_key = 'business-client-batch'
WHERE id = '55555555-5555-4555-8555-555555555511';
UPDATE public.jumia_product_export_selections
SET captured_at = statement_timestamp() - interval '25 hours',
    expires_at = statement_timestamp() - interval '1 second'
WHERE id = current_setting('test.jumia_batch_selection')::uuid;
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
      '{idempotencyKey}', '"jumia-expired-selection-new-key"'::jsonb)
  )$$,
  '22023', 'Jumia selection is unavailable or expired',
  'an expired existing selection rejects a fresh intent before source checks'
);
RESET ROLE;
UPDATE public.marketplace_integrations SET is_active = false, marketplace_key = 'changed-client'
WHERE id = '55555555-5555-4555-8555-555555555511';
RESET ROLE;
UPDATE public.merchants SET plan_tier = 'free'
WHERE id = '22222222-2222-4222-8222-222222222211';
DELETE FROM public.jumia_product_export_selections
WHERE id = current_setting('test.jumia_batch_selection')::uuid;
SET LOCAL ROLE authenticated;
SELECT status AS cancelled_replay_status, replayed AS cancelled_replay
FROM public.create_jumia_product_export_batch_intent(
  jsonb_set(current_setting('test.jumia_batch_intent')::jsonb,
    '{idempotencyKey}', '"jumia-whole-key-2"'::jsonb)
)
\gset
SELECT is(:'cancelled_replay'::boolean, true, 'replay stays available after expiry, downgrade, deactivation, and selection cleanup');
SELECT is(:'cancelled_replay_status'::text, 'cancelled', 'cancelled key replay cannot restart prior work');
RESET ROLE;
UPDATE public.marketplace_integrations SET marketplace_key = 'business-client-batch'
WHERE id = '55555555-5555-4555-8555-555555555511';
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'partial_batch_id'::uuid
    AND source_product_id = '44444444-4444-4444-8444-444444444411'
    AND product_id IS NOT NULL),
  'selection cleanup does not remove the batch source snapshot');
RESET ROLE;
DELETE FROM public.products
WHERE id = '44444444-4444-4444-8444-444444444411';
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'partial_batch_id'::uuid
    AND source_product_id = '44444444-4444-4444-8444-444444444411'
    AND product_id IS NULL AND source_version IS NOT NULL),
  'source product deletion preserves immutable batch identity while nulling the live link');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = '66666666-6666-4666-8666-666666666611'
    AND source_product_id = '44444444-4444-4444-8444-444444444411'
    AND source_variant_id = '99999999-9999-4999-8999-999999999411'
    AND product_id IS NULL AND variant_id IS NULL AND source_version = repeat('0',64)),
  'product-family deletion nulls both live links while retaining original product and variant identity');
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', '11111111-1111-4111-8111-111111111202'
)::text, true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111202', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batches
  WHERE id = :'partial_batch_id'::uuid), 0, 'cross-tenant authenticated history is hidden by RLS');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
