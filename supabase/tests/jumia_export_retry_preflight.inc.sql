-- Included by the existing session-identity-scoped R4 settlement replay suite.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL synchronous_commit='on';
SET LOCAL plpgsql.check_asserts=on;

\ir jumia_create_claim_fixture.inc.sql
\ir jumia_create_settlement_attempt.inc.sql

DO $test$
DECLARE f pg_temp.create_fixture%ROWTYPE; claim jsonb; target uuid; owner_id uuid; req uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  ASSERT NOT has_function_privilege('anon','public.retry_jumia_export_preflight(uuid,uuid,uuid)','EXECUTE');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.settlement_worker_claims(),true);
  claim:=public.claim_jumia_export_preflight('production');
  RESET SESSION AUTHORIZATION;
  ASSERT claim->>'batchId'=f.batch_id::text;
  target:=(claim->>'itemId')::uuid;
  UPDATE public.jumia_product_export_batches SET status='preflight_blocked' WHERE id=f.batch_id;
  UPDATE public.jumia_product_export_batch_items SET duplicate_check_status=CASE WHEN id=target THEN 'failed' ELSE 'not_found' END,
    preflight_claim_token=NULL,preflight_claim_deadline=NULL WHERE batch_id=f.batch_id;
  UPDATE jumia_pf.reservation SET failures=5,completed=clock_timestamp() WHERE item_id=target;
  SELECT m.user_id INTO STRICT owner_id FROM public.merchants m WHERE m.id=(claim->>'merchantId')::uuid;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);

  ASSERT public.retry_jumia_export_preflight(gen_random_uuid(),f.batch_id,req) IS NULL;
  UPDATE public.jumia_product_export_batch_items SET duplicate_check_status='found' WHERE id=target;
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,req) IS NULL,
    'found is never a retryable transport failure';
  UPDATE public.jumia_product_export_batch_items SET duplicate_check_status='failed' WHERE id=target;
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,req)=
    jsonb_build_object('batchId',f.batch_id,'requeued',1), 'requeue the exact selected transition';
  ASSERT (SELECT i.duplicate_check_status='queued' AND i.submission_status='queued'
    FROM public.jumia_product_export_batch_items i WHERE i.id=target);
  ASSERT (SELECT count(*)=2 FROM public.jumia_product_export_batch_items i WHERE i.batch_id=f.batch_id AND i.duplicate_check_status='not_found');
  ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id=f.batch_id);
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,req)=
    jsonb_build_object('batchId',f.batch_id,'requeued',1), 'same request reads its fixed positive receipt';
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,gen_random_uuid()) IS NULL;
END $test$;

ROLLBACK;
