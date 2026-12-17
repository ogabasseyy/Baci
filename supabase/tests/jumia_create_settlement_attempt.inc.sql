-- Test-only preparation with real R3 absence and R4 finalization. Keep each
-- controlled provider observation synthetic; this file never commits.
CREATE FUNCTION pg_temp.settlement_worker_claims() RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_build_object('role','jumia_preflight_worker','jumia_preflight_context','server-duplicate-preflight',
    'iat',t,'exp',t+15,'jti',gen_random_uuid())::text FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) q
$$;
GRANT EXECUTE ON FUNCTION pg_temp.settlement_worker_claims() TO jumia_preflight_worker;

CREATE FUNCTION pg_temp.settlement_prepare_attempt(p_attempt uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE f pg_temp.create_fixture%ROWTYPE; preflight jsonb; frame jsonb;
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  FOR n IN 1..3 LOOP
    PERFORM set_config('request.jwt.claims',pg_temp.settlement_worker_claims(),true);
    preflight:=public.claim_jumia_export_preflight('production');
    ASSERT preflight->>'batchId'=f.batch_id::text AND public.finish_jumia_export_preflight(preflight,'{"kind":"absent"}'),
      'real R3 absence evidence';
  END LOOP;
  RESET SESSION AUTHORIZATION;
  frame:=jumia_create_private.finalize_create_groups(f.batch_id,f.proof_id,jsonb_build_array(f.pack,f.sibling_pack))->0;
  ASSERT frame IS NOT NULL,'real R4 preparation';
  RETURN frame||jsonb_build_object('attemptId',p_attempt,'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
END $$;

-- Historical synthetic attempt for rollback-only settlement tests. This is
-- not a claim test. The dedicated two-transaction case calls the real claim.
CREATE FUNCTION pg_temp.seed_settlement_attempt(p_frame jsonb,p_prior xid8) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  g uuid:=(p_frame->>'feedGroupId')::uuid; b uuid:=(p_frame->>'batchId')::uuid;
  a uuid:=(p_frame->>'attemptId')::uuid; digest text:=p_frame->>'wireSha256'; t timestamptz:=clock_timestamp();
  iat numeric:=floor(extract(epoch FROM t)); d timestamptz:=to_timestamp((p_frame->>'dispatchBefore')::numeric/1000);
BEGIN
  ASSERT pg_xact_status(p_prior)='committed','fixture provenance points at the earlier committed temporary table transaction';
  ASSERT jumia_quota_private.take_slot(a,iat,iat+2),'test attempt consumes real quota';
  -- Test the regression even against the previous schema before created_xid.
  IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='jumia_create_private.attempt'::regclass AND attname='created_xid' AND NOT attisdropped) THEN
    EXECUTE 'INSERT INTO jumia_create_private.attempt(feed_group_id,attempt_id,frame,wire_sha256,attempted_at,dispatch_before,created_xid)
      VALUES($1,$2,$3,decode($4,''hex''),$5,$6,$7)' USING g,a,p_frame,digest,t,d,p_prior;
  ELSE
    INSERT INTO jumia_create_private.attempt(feed_group_id,attempt_id,frame,wire_sha256,attempted_at,dispatch_before)
      VALUES(g,a,p_frame,decode(digest,'hex'),t,d);
  END IF;
  UPDATE public.jumia_product_export_batch_feeds SET status='submission_unknown',attempt_token=a,
    outbound_payload_digest=digest,first_submission_attempt_at=t,last_attempt_at=t,updated_at=t WHERE id=g;
  UPDATE public.jumia_product_export_batch_items SET submission_status='submission_unknown',updated_at=t WHERE batch_feed_id=g;
  UPDATE public.jumia_product_export_batches SET status='submission_unknown',updated_at=t WHERE id=b;
END $$;

-- Reuse the second real R2/R3-protected group in the fixture for the competing
-- already-committed synthetic receipt witness.
CREATE FUNCTION pg_temp.seed_competing_settlement_attempt(p_original jsonb,p_prior xid8) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE made jsonb;
BEGIN
  SELECT frame INTO STRICT made FROM jumia_create_private.feed_group g
    WHERE g.batch_id=(p_original->>'batchId')::uuid AND g.id<>(p_original->>'feedGroupId')::uuid;
  made:=made||jsonb_build_object('attemptId',gen_random_uuid(),'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
  PERFORM pg_temp.seed_settlement_attempt(made,p_prior);
  RETURN made;
END $$;
