-- Exercise the real verified RPC across two sessions using the disposable
-- merchant and frozen selection just committed by concurrency-01.
DO $race$
DECLARE
  connection text := pg_temp.jumia_dblink_conn();
  a_pid integer;
  b_pid integer;
  refs jsonb := jsonb_build_object(
    'merchantId','22222222-2222-4222-8222-222222222221',
    'integrationId','55555555-5555-4555-8555-555555555221',
    'selectionId',current_setting('test.jumia_batch_race_selection'),
    'sourceCategoryId','33333333-3333-4333-8333-333333333221',
    'jumiaCategoryCode','1900'
  );
  digest text;
  v_call text;
  first jsonb;
  second jsonb;
  v_batch_id uuid;
  peer text;
  blocked boolean := false;
BEGIN
  PERFORM dblink_connect('jumia_r7_a', connection);
  PERFORM dblink_connect('jumia_r7_b', connection);
  SELECT pid INTO STRICT a_pid FROM dblink('jumia_r7_a','SELECT pg_backend_pid()') AS t(pid integer);
  SELECT pid INTO STRICT b_pid FROM dblink('jumia_r7_b','SELECT pg_backend_pid()') AS t(pid integer);
  FOREACH peer IN ARRAY ARRAY['jumia_r7_a','jumia_r7_b'] LOOP
    PERFORM dblink_exec(peer,'SET ROLE authenticated');
    PERFORM dblink_exec(peer,$claims$SET request.jwt.claims =
      '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$claims$);
    PERFORM dblink_exec(peer,$claim$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$claim$);
  END LOOP;
  SELECT token INTO STRICT digest FROM dblink('jumia_r7_a', format(
    'SELECT public.handoff_jumia_export_batch_v1(%L::jsonb)->>''digest''', refs
  )) AS result(token text);
  ASSERT digest ~ '^jumia-exact-batch-v1:[0-9a-f]{64}$', 'verified source digest must exist';
  v_call := format('SELECT public.handoff_jumia_export_batch_v1(%L::jsonb)',
    refs || jsonb_build_object('digest',digest,'idempotencyKey','verified-same-key-race'));

  PERFORM dblink_exec('jumia_r7_a','BEGIN');
  SELECT result.value INTO STRICT first FROM dblink('jumia_r7_a',v_call) AS result(value jsonb);
  IF first->'replayed' IS DISTINCT FROM 'false'::jsonb OR first->>'status' IS DISTINCT FROM 'preflight'
  THEN RAISE EXCEPTION 'first verified key did not stage a new intent'; END IF;
  PERFORM dblink_send_query('jumia_r7_b',v_call);
  FOR spin IN 1..80 LOOP
    IF a_pid = ANY(pg_blocking_pids(b_pid)) THEN
      blocked := true;
      EXIT;
    END IF;
    PERFORM pg_sleep(0.005);
  END LOOP;
  IF NOT blocked THEN RAISE EXCEPTION 'verified handoff did not wait on the same key'; END IF;
  PERFORM dblink_exec('jumia_r7_a','COMMIT');
  SELECT result.value INTO STRICT second FROM dblink_get_result('jumia_r7_b') AS result(value jsonb);
  PERFORM * FROM dblink_get_result('jumia_r7_b') AS result(value jsonb);
  IF second->'replayed' IS DISTINCT FROM 'true'::jsonb OR second->'batch_id' IS DISTINCT FROM first->'batch_id'
  THEN RAISE EXCEPTION 'concurrent verified handoff did not replay the first batch'; END IF;
  v_batch_id := (first->>'batch_id')::uuid;
  IF (SELECT count(*) FROM public.jumia_product_export_batches WHERE merchant_id=(refs->>'merchantId')::uuid
    AND idempotency_key='verified-same-key-race') <> 1
  THEN RAISE EXCEPTION 'concurrent verified handoff created more than one batch'; END IF;
  PERFORM dblink_disconnect('jumia_r7_a');
  PERFORM dblink_disconnect('jumia_r7_b');
  -- Remove only this inert test row to leave predecessor race setup unchanged.
  DELETE FROM public.jumia_product_export_batch_items WHERE batch_id=v_batch_id;
  DELETE FROM public.jumia_product_export_batches WHERE id=v_batch_id;
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_r7_a','jumia_r7_b');
  RAISE;
END;
$race$;

SELECT pass('independent verified requests with a concurrent key serialize and return one batch');
