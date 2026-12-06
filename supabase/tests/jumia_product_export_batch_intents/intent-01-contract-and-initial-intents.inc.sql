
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
-- Attribute fixture-only merchant/staff writes before there is a caller JWT.
SET LOCAL app.audit_actor_user_id = '11111111-1111-4111-8111-111111111201';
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

SET LOCAL app.audit_actor_user_id TO DEFAULT;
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
