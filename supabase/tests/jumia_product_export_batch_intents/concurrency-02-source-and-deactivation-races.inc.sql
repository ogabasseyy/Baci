
DO $source_race$
DECLARE
  v_connection text;
  v_create_pid integer;
  v_update_pid integer;
  v_intent jsonb;
  v_query text;
  v_blocked boolean := false;
  v_spins integer;
  v_updated_id uuid;
BEGIN
  v_connection := pg_temp.jumia_dblink_conn();
  PERFORM dblink_connect('jumia_source_create', v_connection);
  PERFORM dblink_connect('jumia_source_update', v_connection);
  SELECT pid INTO v_create_pid FROM dblink('jumia_source_create',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO v_update_pid FROM dblink('jumia_source_update',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  v_intent := jsonb_build_object(
    'merchantId', '22222222-2222-4222-8222-222222222221',
    'integrationId', '55555555-5555-4555-8555-555555555221',
    'businessClientCode', 'business-client-race',
    'idempotencyKey', 'jumia-source-lock-key-001',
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
  PERFORM dblink_exec('jumia_source_create', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_source_create', $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_source_create', $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_source_create', 'BEGIN');
  IF NOT EXISTS (
    SELECT 1 FROM dblink('jumia_source_create', v_query) AS result(status text, replayed boolean)
    WHERE result.status = 'preflight' AND NOT result.replayed
  ) THEN
    RAISE EXCEPTION 'source-race intent was not accepted before concurrent update';
  END IF;
  PERFORM dblink_send_query('jumia_source_update',
    'UPDATE public.products SET sku = ''RACE-1-CONCURRENT'' WHERE id = ''44444444-4444-4444-8444-444444444221'' RETURNING id');
  FOR v_spins IN 1..300 LOOP
    IF v_create_pid = ANY(pg_catalog.pg_blocking_pids(v_update_pid)) THEN
      v_blocked := true;
      EXIT;
    END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'concurrent product mutation did not wait for the captured source intent';
  END IF;
  PERFORM dblink_exec('jumia_source_create', 'COMMIT');
  SELECT updated.id INTO v_updated_id
  FROM dblink_get_result('jumia_source_update') AS updated(id uuid);
  PERFORM * FROM dblink_get_result('jumia_source_update') AS updated(id uuid);
  IF v_updated_id <> '44444444-4444-4444-8444-444444444221'::uuid THEN
    RAISE EXCEPTION 'concurrent source update failed after batch capture committed';
  END IF;
  PERFORM pg_catalog.set_config('test.jumia_source_race_intent', v_intent::text, false);
  PERFORM pg_catalog.set_config('test.jumia_source_race_blocked', v_blocked::text, false);
  PERFORM dblink_disconnect('jumia_source_create');
  PERFORM dblink_disconnect('jumia_source_update');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_source_create', 'jumia_source_update');
  RAISE;
END;
$source_race$;

SELECT is(current_setting('test.jumia_source_race_blocked'), 'true',
  'source mutation waits until bounded canonical snapshot intent commits');
BEGIN;
SELECT pg_catalog.set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_source_race_intent')::jsonb,
      '{idempotencyKey}', '"jumia-source-now-stale-002"'::jsonb)
  )$$,
  '22023', 'Jumia selection source is stale or out of scope',
  'a new intent rejects the version changed immediately after its captured commit'
);
RESET ROLE;
COMMIT;

BEGIN;
SELECT pg_catalog.set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('test.jumia_deactivation_race_selection', selection_id::text, false)
FROM public.create_jumia_product_export_selection(
  '22222222-2222-4222-8222-222222222221',
  '33333333-3333-4333-8333-333333333221'
);
RESET ROLE;
COMMIT;

DO $deactivation_race$
DECLARE
  v_connection text;
  v_create_pid integer;
  v_update_pid integer;
  v_intent jsonb;
  v_query text;
  v_batch_id uuid;
  v_deactivated_id uuid;
  v_status text;
  v_blocked boolean := false;
  v_spins integer;
BEGIN
  v_connection := pg_temp.jumia_dblink_conn();
  PERFORM dblink_connect('jumia_deactivate_create', v_connection);
  PERFORM dblink_connect('jumia_deactivate_update', v_connection);
  SELECT pid INTO v_create_pid FROM dblink('jumia_deactivate_create',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO v_update_pid FROM dblink('jumia_deactivate_update',
    'SELECT pg_catalog.pg_backend_pid()') AS t(pid integer);
  v_intent := jsonb_build_object(
    'merchantId', '22222222-2222-4222-8222-222222222221',
    'integrationId', '55555555-5555-4555-8555-555555555221',
    'businessClientCode', 'business-client-race',
    'idempotencyKey', 'jumia-deactivation-race-key-001',
    'selectionId', current_setting('test.jumia_deactivation_race_selection'),
    'sourceCategoryId', '33333333-3333-4333-8333-333333333221',
    'productIds', jsonb_build_array('44444444-4444-4444-8444-444444444221'),
    'sourceVersions', (SELECT jsonb_agg(jsonb_build_object(
      'productId', item.product_id, 'sourceVersion', item.source_version
    ) ORDER BY item.product_id)
      FROM public.jumia_product_export_selection_items AS item
      WHERE item.selection_id = current_setting('test.jumia_deactivation_race_selection')::uuid),
    'items', jsonb_build_array(jsonb_build_object(
      'productId', '44444444-4444-4444-8444-444444444221', 'variantId', NULL,
      'parentSku', 'RACE-1', 'sellerSku', 'RACE-DEACTIVATION-1',
      'jumiaCategoryCode', '1900', 'mappingIntent', '{}'::jsonb
    ))
  );
  v_query := format(
    'SELECT batch_id, status FROM public.create_jumia_product_export_batch_intent(%L::jsonb)',
    v_intent::text
  );
  PERFORM dblink_exec('jumia_deactivate_create', 'SET ROLE authenticated');
  PERFORM dblink_exec('jumia_deactivate_create',
    $claims$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
  PERFORM dblink_exec('jumia_deactivate_create',
    $claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  PERFORM dblink_exec('jumia_deactivate_create', 'BEGIN');
  SELECT batch_id, status INTO v_batch_id, v_status
  FROM dblink('jumia_deactivate_create', v_query) AS result(batch_id uuid, status text);
  IF v_status <> 'preflight' THEN
    RAISE EXCEPTION 'create/deactivation race did not capture a preflight intent';
  END IF;
  PERFORM dblink_send_query('jumia_deactivate_update',
    'UPDATE public.marketplace_integrations SET is_active = false WHERE id = ''55555555-5555-4555-8555-555555555221'' RETURNING id');
  FOR v_spins IN 1..300 LOOP
    IF v_create_pid = ANY(pg_catalog.pg_blocking_pids(v_update_pid)) THEN
      v_blocked := true;
      EXIT;
    END IF;
    PERFORM pg_catalog.pg_sleep(0.01);
  END LOOP;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'deactivation did not wait for the accepted intent transaction';
  END IF;
  PERFORM dblink_exec('jumia_deactivate_create', 'COMMIT');
  SELECT result.id INTO v_deactivated_id
  FROM dblink_get_result('jumia_deactivate_update') AS result(id uuid);
  PERFORM * FROM dblink_get_result('jumia_deactivate_update') AS result(id uuid);
  IF v_deactivated_id <> '55555555-5555-4555-8555-555555555221'::uuid THEN
    RAISE EXCEPTION 'integration deactivation failed after accepted intent committed';
  END IF;
  PERFORM set_config('test.jumia_deactivation_race_batch_id', v_batch_id::text, false);
  PERFORM set_config('test.jumia_deactivation_race_intent', v_intent::text, false);
  PERFORM set_config('test.jumia_deactivation_race_blocked', v_blocked::text, false);
  PERFORM dblink_disconnect('jumia_deactivate_create');
  PERFORM dblink_disconnect('jumia_deactivate_update');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_deactivate_create', 'jumia_deactivate_update');
  RAISE;
END;
$deactivation_race$;

SELECT is(current_setting('test.jumia_deactivation_race_blocked'), 'true',
  'integration deactivation waits for an in-flight accepted intent');
SELECT is((SELECT status FROM public.jumia_product_export_batches
  WHERE id = current_setting('test.jumia_deactivation_race_batch_id')::uuid), 'cancelled',
  'deactivation fences an intent committed immediately before disconnect');
SELECT is((SELECT cancelled_items FROM public.jumia_product_export_batches
  WHERE id = current_setting('test.jumia_deactivation_race_batch_id')::uuid), 1,
  'deactivation persists the full unsent tally from the accepted intent');
BEGIN;
SELECT pg_catalog.set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111221', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT * FROM public.create_jumia_product_export_batch_intent(
    jsonb_set(current_setting('test.jumia_deactivation_race_intent')::jsonb,
      '{idempotencyKey}', '"jumia-after-deactivation-rejected"'::jsonb)
  )$$,
  '55000', 'Jumia integration destination unavailable',
  'creation that linearizes after deactivation is rejected'
);
RESET ROLE;
COMMIT;
