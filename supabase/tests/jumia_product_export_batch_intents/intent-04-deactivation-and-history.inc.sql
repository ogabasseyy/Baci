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
