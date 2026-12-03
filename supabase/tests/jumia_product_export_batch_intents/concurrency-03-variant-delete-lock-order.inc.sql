
-- A catalog writer holds the variant before DELETE; its installed media trigger
-- takes the parent row. Acceptance must not wait on the child while holding it.
UPDATE public.marketplace_integrations SET is_active = true
WHERE id = '55555555-5555-4555-8555-555555555221';
UPDATE public.products SET has_variants = true
WHERE id = '44444444-4444-4444-8444-444444444221';
INSERT INTO public.product_variants (
  id, product_id, merchant_id, attributes, sku, stock_quantity, primary_image
) VALUES
  ('99999999-9999-4999-8999-999999999221', '44444444-4444-4444-8444-444444444221',
   '22222222-2222-4222-8222-222222222221', '{"color":"Black"}', 'RACE-BLACK', 5, 'https://example.test/black.jpg'),
  ('99999999-9999-4999-8999-999999999222', '44444444-4444-4444-8444-444444444221',
   '22222222-2222-4222-8222-222222222221', '{"color":"Blue"}', 'RACE-BLUE', 5, 'https://example.test/blue.jpg');
SELECT ok((SELECT color_images ? 'Black' AND color_images ? 'Blue' FROM public.products
  WHERE id = '44444444-4444-4444-8444-444444444221'),
  'installed catalog trigger projects both variant colors before contention');

-- Build the client contract from the R1 selection and the currently sellable
-- fixture variants. Calling this again after DELETE is an actual selection reload.
CREATE FUNCTION pg_temp.variant_race_intent(p_key text, p_selection uuid)
RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT current_setting('test.jumia_source_race_intent')::jsonb || jsonb_build_object(
    'idempotencyKey', p_key, 'selectionId', p_selection,
    'sourceVersions', jsonb_build_array(jsonb_build_object(
      'productId', item.product_id, 'sourceVersion', item.source_version)),
    'items', (SELECT jsonb_agg(jsonb_build_object(
      'productId', item.product_id, 'variantId', variant.id, 'parentSku', 'RACE-1-CONCURRENT',
      'sellerSku', variant.sku, 'jumiaCategoryCode', '1900', 'mappingIntent', '{}'::jsonb
    ) ORDER BY variant.id)
      FROM public.product_variants AS variant WHERE variant.product_id = item.product_id
        AND NOT COALESCE(variant.is_inventory_anchor, false))
  )
  FROM public.jumia_product_export_selection_items AS item
  WHERE item.selection_id = p_selection AND item.product_id = '44444444-4444-4444-8444-444444444221';
$$;

BEGIN;
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT selection_id AS before_delete_selection FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221', '33333333-3333-4333-8333-333333333221')
\gset
RESET ROLE;
SELECT set_config('test.jumia_variant_history',
  pg_temp.variant_race_intent('jumia-variant-history', :'before_delete_selection')::text, false);
SELECT set_config('test.jumia_variant_fresh', jsonb_set(current_setting('test.jumia_variant_history')::jsonb,
  '{idempotencyKey}', '"jumia-variant-fresh"')::text, false);
SET LOCAL ROLE authenticated;
SELECT batch_id AS variant_history_batch FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_history')::jsonb)
\gset
COMMIT;

CREATE TEMP VIEW jumia_variant_row_counts AS
SELECT ARRAY[
  (SELECT count(*) FROM public.jumia_product_export_batches WHERE merchant_id = '22222222-2222-4222-8222-222222222221'),
  (SELECT count(*) FROM public.jumia_product_export_batch_items WHERE merchant_id = '22222222-2222-4222-8222-222222222221'),
  (SELECT count(*) FROM public.jumia_product_export_batch_feeds WHERE merchant_id = '22222222-2222-4222-8222-222222222221')
] AS counts;
SELECT counts AS before_contention FROM jumia_variant_row_counts
\gset

SELECT dblink_connect('jumia_variant_delete', pg_temp.jumia_dblink_conn());
SELECT dblink_exec('jumia_variant_delete', 'BEGIN');
SELECT id FROM dblink('jumia_variant_delete',
  'SELECT id FROM public.product_variants WHERE id = ''99999999-9999-4999-8999-999999999221'' FOR UPDATE'
) AS locked_variant(id uuid);

BEGIN;
-- This is only a watchdog: a blocking implementation gets 57014, not our
-- domain-specific 55P03. No lock_timeout is used to simulate NOWAIT.
SET LOCAL statement_timeout = '3s';
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT replayed FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_history')::jsonb)), true,
  'an existing equivalent key replays even while the source variant is locked');
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_fresh')::jsonb)$$,
  '55P03', 'Jumia selection source is busy; reload and retry',
  'fresh acceptance returns a retryable contention error without waiting on the held variant');
RESET ROLE;
SELECT is((SELECT counts FROM jumia_variant_row_counts), :'before_contention'::bigint[],
  'contention leaves no batch, item or feed side effects');
SELECT throws_ok($$DELETE FROM public.products WHERE id = '44444444-4444-4444-8444-444444444221'$$,
  '55P03', 'Jumia product history is busy; retry deletion',
  'product deletion never holds history waiting for the competing catalog variant transaction');
SELECT ok(EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'variant_history_batch' AND product_id IS NOT NULL
    AND variant_id = '99999999-9999-4999-8999-999999999221'),
  'failed concurrent product delete leaves both history links intact');
SELECT is(dblink_exec('jumia_variant_delete',
  'DELETE FROM public.product_variants WHERE id = ''99999999-9999-4999-8999-999999999221'''),
  'DELETE 1', 'catalog DELETE can complete before the calling transaction ends');
SELECT dblink_exec('jumia_variant_delete', 'COMMIT');
SELECT dblink_disconnect('jumia_variant_delete');
SELECT ok((SELECT NOT (color_images ? 'Black') AND color_images ? 'Blue' FROM public.products
  WHERE id = '44444444-4444-4444-8444-444444444221'),
  'the real catalog trigger removed only the deleted variant media');
SELECT ok(EXISTS (
  SELECT 1 FROM public.jumia_product_export_batch_items
  WHERE batch_id = :'variant_history_batch' AND product_id = '44444444-4444-4444-8444-444444444221'
    AND variant_id IS NULL AND source_product_id = '44444444-4444-4444-8444-444444444221'
    AND source_variant_id = '99999999-9999-4999-8999-999999999221'
), 'variant deletion preserves the product link and immutable source identities');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT * FROM public.create_jumia_product_export_batch_intent(
  current_setting('test.jumia_variant_fresh')::jsonb)$$,
  '22023', 'Jumia selection source is stale or out of scope',
  'after deletion a stale selection is rejected, not mistaken for contention');
SELECT selection_id AS after_delete_selection FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221', '33333333-3333-4333-8333-333333333221')
\gset
RESET ROLE;
SELECT pg_temp.variant_race_intent('jumia-variant-fresh', :'after_delete_selection') AS reloaded
\gset
SET LOCAL ROLE authenticated;
SELECT ok((SELECT status = 'preflight' AND total_items = 1 AND NOT replayed
  FROM public.create_jumia_product_export_batch_intent(:'reloaded'::jsonb)),
  'the same fresh key succeeds once for the surviving variant after selection reload');
RESET ROLE;
COMMIT;

SELECT set_config('test.jumia_expiry_intent', :'reloaded', false) IS NOT NULL;
