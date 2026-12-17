BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
\ir pgtap_public_execute.sql
SET LOCAL search_path = public, extensions;
SELECT plan(27);

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  ('11111111-1111-4111-8111-111111111701', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'handoff-owner@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('11111111-1111-4111-8111-111111111702', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'handoff-other@example.test', 'test', now(), now(), now(), '{}', '{}');
SET LOCAL app.audit_actor_user_id = '11111111-1111-4111-8111-111111111701';
INSERT INTO public.merchants (id,user_id,email,business_name,slug,plan_tier,premium_features)
VALUES ('22222222-2222-4222-8222-222222222711','11111111-1111-4111-8111-111111111701',
  'handoff-owner@example.test','Handoff Merchant','synthetic-jumia-handoff','pro','[]');
INSERT INTO public.categories (id,merchant_id,name,slug,is_active)
VALUES ('33333333-3333-4333-8333-333333333711','22222222-2222-4222-8222-222222222711',
  'Gaming','synthetic-gaming',true);
INSERT INTO public.products (id,merchant_id,name,description,price,status,sku,stock,
  stock_quantity,manage_stock,has_variants,category,category_id,images)
VALUES
  ('44444444-4444-4444-8444-444444444711','22222222-2222-4222-8222-222222222711',
    'First','Synthetic',100,'active','PS5 SLIM',5,5,true,false,'Gaming','33333333-3333-4333-8333-333333333711','[]'),
  ('44444444-4444-4444-8444-444444444712','22222222-2222-4222-8222-222222222711',
    'Second','Synthetic',200,'active','SYN-2',5,5,true,true,'Gaming','33333333-3333-4333-8333-333333333711','[]'),
  ('44444444-4444-4444-8444-444444444713','22222222-2222-4222-8222-222222222711',
    'Inventory anchor only','Synthetic',300,'active','SYN-ANCHOR-PRODUCT',5,5,true,true,'Gaming','33333333-3333-4333-8333-333333333711','[]');
INSERT INTO public.product_variants (id,product_id,merchant_id,attributes,sku,stock_quantity,is_inventory_anchor)
VALUES
  ('99999999-9999-4999-8999-999999999711','44444444-4444-4444-8444-444444444712',
    '22222222-2222-4222-8222-222222222711','{"size":"Small"}','SYN-2-S',5,false),
  ('99999999-9999-4999-8999-999999999712','44444444-4444-4444-8444-444444444712',
    '22222222-2222-4222-8222-222222222711','{"size":"Large"}',repeat('é',256),5,false),
  ('99999999-9999-4999-8999-999999999713','44444444-4444-4444-8444-444444444713',
    '22222222-2222-4222-8222-222222222711','{}','SYN-ANCHOR-INTERNAL',5,true);
-- Reproduce a historical variant flag/anchor pair. Current catalog writes
-- cannot create it. Restore the single catalog trigger before taking a snapshot.
ALTER TABLE public.products DISABLE TRIGGER trg_validate_product_inventory_anchor;
UPDATE public.products SET inventory_anchor_variant_id='99999999-9999-4999-8999-999999999713'
  WHERE id='44444444-4444-4444-8444-444444444713';
ALTER TABLE public.products ENABLE TRIGGER trg_validate_product_inventory_anchor;
INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active)
VALUES ('55555555-5555-4555-8555-555555555711','22222222-2222-4222-8222-222222222711',
  'jumia','synthetic-shop-a','synthetic-client','NG',true);
-- Check effective requester ACLs while the private object names are still resolvable.
SELECT ok(has_function_privilege('authenticated','public.handoff_jumia_export_batch_v1(jsonb)','EXECUTE')
 AND NOT has_function_privilege('anon','public.handoff_jumia_export_batch_v1(jsonb)','EXECUTE')
 AND NOT has_function_privilege('service_role','public.handoff_jumia_export_batch_v1(jsonb)','EXECUTE')
 AND NOT has_function_privilege('authenticated','private.create_jumia_product_export_batch_intent(jsonb)','EXECUTE'),
 'only the narrow public requester entry point is callable');
SELECT ok(NOT has_table_privilege('authenticated','private.jumia_verified_batch_handoffs_v1','SELECT,INSERT,UPDATE,DELETE')
  AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'private.jumia_verified_batch_handoffs_v1'::regclass),
 'the requester cannot read or mutate proof bindings directly');

SET LOCAL app.audit_actor_user_id TO DEFAULT;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111701',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('test.jumia_handoff_refs', jsonb_build_object(
  'merchantId','22222222-2222-4222-8222-222222222711','sourceCategoryId','33333333-3333-4333-8333-333333333711',
  'selectionId', selection_id,'integrationId','55555555-5555-4555-8555-555555555711','jumiaCategoryCode','42')::text,true)
FROM create_jumia_product_export_selection('22222222-2222-4222-8222-222222222711',
  '33333333-3333-4333-8333-333333333711');

SELECT set_config('test.jumia_handoff_proof',
  handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_refs')::jsonb)::text,true);
SELECT is(current_setting('test.jumia_handoff_proof')::jsonb->>'selectionProductCount','3',
  'complete proof includes every frozen product');
SELECT is(current_setting('test.jumia_handoff_proof')::jsonb->>'selectionItemCount','4',
  'complete proof includes sellable variants and both product-level SKUs');
SELECT is(current_setting('test.jumia_handoff_proof')::jsonb #>> '{intent,items,2,parentSku}','SYN-2-S',
  'variant parent SKU is canonical and deterministic');
SELECT is(current_setting('test.jumia_handoff_proof')::jsonb #>> '{intent,items,3,sellerSku}','SYN-ANCHOR-PRODUCT',
  'consistent inventory anchor falls back to the product SKU');
SELECT is(current_setting('test.jumia_handoff_proof')::jsonb #>> '{intent,items,0,sellerSku}','PS5 SLIM',
  'review preserves the canonical internal space');
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batches WHERE merchant_id =
  '22222222-2222-4222-8222-222222222711'),0,'review alone creates no intent');

SELECT set_config('test.jumia_handoff_submit', (current_setting('test.jumia_handoff_refs')::jsonb
  || jsonb_build_object('digest', current_setting('test.jumia_handoff_proof')::jsonb->>'digest',
    'idempotencyKey','verified-handoff'))::text, true);
SELECT set_config('test.jumia_handoff_batch',
  handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_submit')::jsonb)::text,true);
SELECT is(current_setting('test.jumia_handoff_batch')::jsonb->>'replayed','false','verified handoff creates once');
SELECT is(current_setting('test.jumia_handoff_batch')::jsonb->>'status','preflight','new intent stays inert');
-- Inspect durable rows as the disposable fixture owner. The requester is
-- deliberately not granted direct access to the underlying item table.
RESET ROLE;
SELECT is((SELECT seller_sku FROM public.jumia_product_export_batch_items WHERE
  batch_id=(current_setting('test.jumia_handoff_batch')::jsonb->>'batch_id')::uuid
  AND source_product_id='44444444-4444-4444-8444-444444444711'),
  'PS5 SLIM','persisted SKU keeps its internal space byte for byte');
SELECT is((SELECT seller_sku FROM public.jumia_product_export_batch_items WHERE
  batch_id=(current_setting('test.jumia_handoff_batch')::jsonb->>'batch_id')::uuid
  AND source_variant_id='99999999-9999-4999-8999-999999999712'),
  repeat('é',256),'persisted SKU keeps exactly 512 UTF-8 bytes');
SELECT is((SELECT source_variant_id FROM public.jumia_product_export_batch_items WHERE
  batch_id=(current_setting('test.jumia_handoff_batch')::jsonb->>'batch_id')::uuid
  AND source_product_id='44444444-4444-4444-8444-444444444713'),
  NULL::uuid,'persisted anchor-only intent does not target the inventory variant');
SELECT is((SELECT count(*)::integer FROM public.jumia_product_export_batch_feeds
  WHERE batch_id=(current_setting('test.jumia_handoff_batch')::jsonb->>'batch_id')::uuid),0,'no provider feed was created');

SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT create_jumia_product_export_batch_intent(
  (current_setting('test.jumia_handoff_proof')::jsonb->'intent') ||
  jsonb_build_object('idempotencyKey','verified-handoff'))$q$,
  '23505','Jumia idempotency key conflicts with an existing request','legacy replay cannot impersonate a verified key');
SELECT lives_ok($q$SELECT create_jumia_product_export_batch_intent(
  (current_setting('test.jumia_handoff_proof')::jsonb->'intent') ||
  jsonb_build_object('idempotencyKey','legacy-handoff','r7ExactConfirmation',
    current_setting('test.jumia_handoff_submit')::jsonb))$q$,'legacy intent is backward compatible and cannot forge binding');
SELECT throws_ok($q$SELECT handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_submit')::jsonb
  || '{"idempotencyKey":"legacy-handoff"}')$q$,
  '23505','Jumia idempotency key conflicts with an existing request','legacy first call cannot be promoted with a verified replay');

-- Use fresh snapshots of each malformed SKU so the refusal cannot come
-- from stale source evidence instead of the SKU boundary.
DO $$
DECLARE invalid_sku text;
BEGIN
  FOREACH invalid_sku IN ARRAY ARRAY[repeat('é',256)||'x', U&'\00A0PS5', U&'PS5\0085SLIM'] LOOP
    RESET ROLE;
    UPDATE public.products SET sku=invalid_sku WHERE id='44444444-4444-4444-8444-444444444711';
    SET LOCAL ROLE authenticated;
    PERFORM set_config('test.jumia_bad_sku_refs_' || octet_length(invalid_sku),
      (current_setting('test.jumia_handoff_refs')::jsonb || jsonb_build_object('selectionId',selection_id))::text,true)
    FROM create_jumia_product_export_selection('22222222-2222-4222-8222-222222222711',
      '33333333-3333-4333-8333-333333333711');
    -- Review each malformed value while its own source snapshot is current.
    BEGIN
      PERFORM handoff_jumia_export_batch_v1(current_setting('test.jumia_bad_sku_refs_' || octet_length(invalid_sku))::jsonb);
      PERFORM set_config('test.jumia_sku_refused_' || octet_length(invalid_sku),'false',true);
    EXCEPTION WHEN invalid_parameter_value THEN
      PERFORM set_config('test.jumia_sku_refused_' || octet_length(invalid_sku),'true',true);
    END;
  END LOOP;
END $$;
SELECT is(current_setting('test.jumia_sku_refused_513'),'true','513 UTF-8 bytes are refused');
SELECT is(current_setting('test.jumia_sku_refused_5'),'true','edge Unicode whitespace is refused');
SELECT is(current_setting('test.jumia_sku_refused_9'),'true','internal control characters are refused');
RESET ROLE;
UPDATE public.products SET sku='PS5 SLIM' WHERE id='44444444-4444-4444-8444-444444444711';
ALTER TABLE public.products DISABLE TRIGGER trg_validate_product_inventory_anchor;
UPDATE public.products SET inventory_anchor_variant_id=NULL
  WHERE id='44444444-4444-4444-8444-444444444713';
ALTER TABLE public.products ENABLE TRIGGER trg_validate_product_inventory_anchor;
SET LOCAL ROLE authenticated;
SELECT set_config('test.jumia_mismatched_snapshot',selection_id::text,true)
FROM create_jumia_product_export_selection('22222222-2222-4222-8222-222222222711',
  '33333333-3333-4333-8333-333333333711');
RESET ROLE;
SELECT set_config('test.jumia_mismatched_intent',
  ((current_setting('test.jumia_handoff_proof')::jsonb->'intent') ||
    jsonb_build_object('idempotencyKey','legacy-pointer-mismatch',
      'selectionId',current_setting('test.jumia_mismatched_snapshot'),
      'sourceVersions',jsonb_agg(jsonb_build_object('productId',product_id,'sourceVersion',source_version))))::text,true)
FROM public.jumia_product_export_selection_items
WHERE selection_id=current_setting('test.jumia_mismatched_snapshot')::uuid;
SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT create_jumia_product_export_batch_intent(
  current_setting('test.jumia_mismatched_intent')::jsonb)$q$,
  '22023','Jumia item intent must cover every current sellable variant',
  'direct R2 cannot use product-level fallback when the anchor pointer disagrees');

RESET ROLE;
ALTER TABLE public.products DISABLE TRIGGER trg_validate_product_inventory_anchor;
UPDATE public.products SET inventory_anchor_variant_id='99999999-9999-4999-8999-999999999713'
  WHERE id='44444444-4444-4444-8444-444444444713';
ALTER TABLE public.products ENABLE TRIGGER trg_validate_product_inventory_anchor;
SET LOCAL ROLE authenticated;
SELECT set_config('test.jumia_handoff_refs', (current_setting('test.jumia_handoff_refs')::jsonb
  || jsonb_build_object('selectionId',selection_id))::text,true)
FROM create_jumia_product_export_selection('22222222-2222-4222-8222-222222222711',
  '33333333-3333-4333-8333-333333333711');
SELECT set_config('test.jumia_handoff_fresh_shop_a_digest',
  handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_refs')::jsonb)->>'digest',true);
RESET ROLE;
UPDATE public.marketplace_integrations SET shop_id='synthetic-shop-b' WHERE id='55555555-5555-4555-8555-555555555711';
SET LOCAL ROLE authenticated;
SELECT isnt(handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_refs')::jsonb)->>'digest',
  current_setting('test.jumia_handoff_fresh_shop_a_digest'),'same-client shop retarget changes exact proof');
SELECT throws_ok($q$SELECT handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_refs')::jsonb
  || jsonb_build_object('idempotencyKey','stale-new-key','digest',current_setting('test.jumia_handoff_fresh_shop_a_digest')))$q$,
  '22023',NULL,'new key cannot stage a stale shop digest');
SELECT set_config('test.jumia_handoff_retarget_digest',
  handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_refs')::jsonb)->>'digest',true);
RESET ROLE;
UPDATE public.products SET price=101 WHERE id='44444444-4444-4444-8444-444444444711';
SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_refs')::jsonb
  || jsonb_build_object('idempotencyKey','unconfirmed-new-source','digest',
    current_setting('test.jumia_handoff_retarget_digest')))$q$,
  '22023',NULL,'a same-shop source edit refuses a new intent');
RESET ROLE;
UPDATE public.marketplace_integrations SET is_active=false WHERE id='55555555-5555-4555-8555-555555555711';
UPDATE public.jumia_product_export_selections SET captured_at=now()-interval '2 hours',
  expires_at=now()-interval '1 hour' WHERE id=(current_setting('test.jumia_handoff_submit')::jsonb->>'selectionId')::uuid;
SET LOCAL app.audit_actor_user_id = '11111111-1111-4111-8111-111111111701';
UPDATE public.merchants SET plan_tier='free' WHERE id='22222222-2222-4222-8222-222222222711';
SET LOCAL app.audit_actor_user_id TO DEFAULT;
SET LOCAL ROLE authenticated;
SELECT is(handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_submit')::jsonb)->>'batch_id',
  current_setting('test.jumia_handoff_batch')::jsonb->>'batch_id','original confirmation still replays after expiry, downgrade and disconnect');
SELECT throws_ok($q$SELECT handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_submit')::jsonb
  || '{"jumiaCategoryCode":"43"}')$q$,'23505','Jumia idempotency key conflicts with an existing request',
  'same key cannot change the mapped category on replay');
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111702',true);
SELECT throws_ok($q$SELECT handoff_jumia_export_batch_v1(current_setting('test.jumia_handoff_submit')::jsonb)$q$,
  '42501',NULL,'another tenant cannot use the key or confirmation');

DO $$
DECLARE diagnostic text;
BEGIN
  FOR diagnostic IN SELECT * FROM finish() LOOP
    RAISE EXCEPTION 'Jumia verified handoff contract failed: %', diagnostic;
  END LOOP;
END $$;
ROLLBACK;
