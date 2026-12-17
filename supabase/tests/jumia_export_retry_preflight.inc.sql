-- Included by the existing session-identity-scoped R4 settlement replay suite.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL synchronous_commit='on';
SET LOCAL plpgsql.check_asserts=on;

\ir jumia_create_claim_fixture.inc.sql
\ir jumia_create_settlement_attempt.inc.sql

DO $test$
DECLARE f pg_temp.create_fixture%ROWTYPE; claim jsonb; target uuid; owner_id uuid; req uuid:=gen_random_uuid();
  sibling_state jsonb; sibling uuid; backoff timestamptz;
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
  UPDATE jumia_pf.reservation SET failures=4 WHERE item_id=target;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.settlement_worker_claims(),true);
  ASSERT public.finish_jumia_export_preflight(claim,'{"kind":"retry","delaySeconds":86400}'),
    'real worker transition exhausts a lookup while siblings are still queued';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT status='preflight_blocked' FROM public.jumia_product_export_batches WHERE id=f.batch_id);
  SELECT due INTO STRICT backoff FROM jumia_pf.reservation WHERE item_id=target;
  ASSERT backoff>clock_timestamp()+interval '23 hours', 'worker preserved provider Retry-After';
  SELECT m.user_id INTO STRICT owner_id FROM public.merchants m WHERE m.id=(claim->>'merchantId')::uuid;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);

  ASSERT public.retry_jumia_export_preflight(gen_random_uuid(),f.batch_id,req) IS NULL;
  UPDATE public.jumia_product_export_batch_items SET duplicate_check_status='found' WHERE id=target;
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,req) IS NULL,
    'found is never a retryable transport failure';
  UPDATE public.jumia_product_export_batch_items SET duplicate_check_status='failed' WHERE id=target;
  SELECT id INTO STRICT sibling FROM public.jumia_product_export_batch_items
    WHERE batch_id=f.batch_id AND id<>target ORDER BY id LIMIT 1;
  UPDATE public.jumia_product_export_batch_items SET duplicate_check_status='checking',
    preflight_claim_deadline=clock_timestamp()-interval '1 second'
    WHERE id=sibling;
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,req) IS NULL,
    'an expired checking sibling without a claim token does not establish eligible membership';
  UPDATE public.jumia_product_export_batch_items SET preflight_claim_token=gen_random_uuid(),
    preflight_claim_generation=preflight_claim_generation+1 WHERE id=sibling;
  SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) INTO sibling_state FROM public.jumia_product_export_batch_items i
    WHERE i.batch_id=f.batch_id AND i.id<>target;
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,req)=
    jsonb_build_object('batchId',f.batch_id,'requeued',1), 'requeue the exact selected transition';
  ASSERT (SELECT i.duplicate_check_status='queued' AND i.submission_status='queued'
    FROM public.jumia_product_export_batch_items i WHERE i.id=target);
  ASSERT (SELECT due=backoff AND failures=0 AND completed IS NULL
    FROM jumia_pf.reservation WHERE item_id=target),
    'immediate explicit retry must not shorten the provider Retry-After';
  ASSERT sibling_state=(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.jumia_product_export_batch_items i
    WHERE i.batch_id=f.batch_id AND i.id<>target), 'retry does not reinitialize queued or valid expired siblings';
  ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id=f.batch_id);
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,req)=
    jsonb_build_object('batchId',f.batch_id,'requeued',1), 'same request reads its fixed positive receipt';
  ASSERT public.retry_jumia_export_preflight((claim->>'merchantId')::uuid,f.batch_id,gen_random_uuid()) IS NULL;
END $test$;

ROLLBACK;
