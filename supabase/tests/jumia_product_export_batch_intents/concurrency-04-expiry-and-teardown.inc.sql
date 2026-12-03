-- Advance each expiry to the instant the waiter is demonstrably blocked,
-- strictly after the RPC's statement timestamp, before releasing integration.
DO $expiry$
DECLARE
  v_base jsonb := current_setting('test.jumia_expiry_intent')::jsonb;
  v_case text;
  v_result text;
  v_sender_pid integer;
  v_lock_pid integer;
  v_spin integer;
BEGIN
  PERFORM dblink_connect('jumia_clock_lock', pg_temp.jumia_dblink_conn());
  PERFORM dblink_connect('jumia_clock_create', pg_temp.jumia_dblink_conn());
  SELECT pid INTO v_sender_pid FROM dblink('jumia_clock_create','SELECT pg_backend_pid()') AS r(pid integer);
  SELECT pid INTO v_lock_pid FROM dblink('jumia_clock_lock','SELECT pg_backend_pid()') AS r(pid integer);
  PERFORM dblink_exec('jumia_clock_create','SET ROLE authenticated');
  PERFORM dblink_exec('jumia_clock_create',$jwt$SET request.jwt.claims = '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111221"}'$jwt$);
  PERFORM dblink_exec('jumia_clock_create',$sub$SET request.jwt.claim.sub = '11111111-1111-4111-8111-111111111221'$sub$);
  FOREACH v_case IN ARRAY ARRAY['plan','selection'] LOOP
    PERFORM dblink_exec('jumia_clock_lock','BEGIN');
    PERFORM * FROM dblink('jumia_clock_lock', format(
      'SELECT id FROM public.marketplace_integrations WHERE id=%L FOR UPDATE', v_base->>'integrationId')) AS r(id uuid);
    PERFORM dblink_send_query('jumia_clock_create',format(
      'SELECT status FROM public.create_jumia_product_export_batch_intent(%L::jsonb)',
      v_base || jsonb_build_object('idempotencyKey','wait-expiry-' || v_case)));
    FOR v_spin IN 1..300 LOOP
      EXIT WHEN v_lock_pid = ANY(pg_blocking_pids(v_sender_pid));
      PERFORM pg_sleep(0.01);
    END LOOP;
    IF NOT v_lock_pid = ANY(pg_blocking_pids(v_sender_pid)) THEN
      RAISE EXCEPTION 'fresh request did not block on integration';
    END IF;
    IF v_case = 'plan' THEN
      PERFORM dblink_exec('jumia_clock_lock', format(
        'UPDATE public.merchants SET plan_expires_at=clock_timestamp() WHERE id=%L',v_base->>'merchantId'));
    ELSE
      PERFORM dblink_exec('jumia_clock_lock', format(
        'UPDATE public.jumia_product_export_selections SET expires_at=clock_timestamp() WHERE id=%L',v_base->>'selectionId'));
    END IF;
    PERFORM dblink_exec('jumia_clock_lock','COMMIT');
    BEGIN
      SELECT status INTO v_result FROM dblink_get_result('jumia_clock_create') AS r(status text);
    EXCEPTION WHEN OTHERS THEN
      v_result := SQLSTATE || ':' || SQLERRM;
    END;
    PERFORM * FROM dblink_get_result('jumia_clock_create') AS r(status text);
    PERFORM set_config('test.jumia_wait_expiry_' || v_case, v_result, false);
    IF v_case = 'plan' THEN
      PERFORM dblink_exec('jumia_clock_lock',format(
        'UPDATE public.merchants SET plan_expires_at=NULL WHERE id=%L',v_base->>'merchantId'));
    END IF;
  END LOOP;
  PERFORM dblink_disconnect('jumia_clock_lock');
  PERFORM dblink_disconnect('jumia_clock_create');
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.jumia_disconnect_open('jumia_clock_lock', 'jumia_clock_create');
  RAISE;
END;
$expiry$;
SELECT is(current_setting('test.jumia_wait_expiry_plan'), '42501:Marketplace sync entitlement required',
  'a plan expiring while the new intent waits cannot authorize fresh work');
SELECT is(current_setting('test.jumia_wait_expiry_selection'), '22023:Jumia selection is unavailable or expired',
  'a selection expiring while the new intent waits cannot authorize fresh work');

BEGIN;
-- The caller transactions have ended; attribute the fixture cleanup independently.
SET LOCAL app.audit_actor_user_id = '11111111-1111-4111-8111-111111111221';
DELETE FROM public.products WHERE id = '44444444-4444-4444-8444-444444444221';
SELECT ok((SELECT count(*) = 2 AND bool_and(product_id IS NULL AND variant_id IS NULL
  AND source_product_id IS NOT NULL AND source_variant_id IS NOT NULL)
  FROM public.jumia_product_export_batch_items WHERE batch_id = :'variant_history_batch'),
  'a clean parent deletion retry preserves both immutable source identities for every linked variant');

DELETE FROM public.jumia_product_export_batch_items
WHERE batch_id IN (SELECT id FROM public.jumia_product_export_batches
  WHERE merchant_id = '22222222-2222-4222-8222-222222222221');
DELETE FROM public.jumia_product_export_batch_feeds
WHERE batch_id IN (SELECT id FROM public.jumia_product_export_batches
  WHERE merchant_id = '22222222-2222-4222-8222-222222222221');
DELETE FROM public.jumia_product_export_batches WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.jumia_product_export_selections WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.products WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.categories WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.marketplace_integrations WHERE merchant_id = '22222222-2222-4222-8222-222222222221';
DELETE FROM public.merchants WHERE id = '22222222-2222-4222-8222-222222222221';
DELETE FROM auth.users WHERE id = '11111111-1111-4111-8111-111111111221';
COMMIT;
