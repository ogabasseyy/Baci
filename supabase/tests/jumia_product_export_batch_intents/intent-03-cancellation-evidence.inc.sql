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
