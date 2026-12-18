-- Real R2 acceptance and R3 proof, reservation, and finish RPCs. Provider and
-- client COMMIT acknowledgment are outside this SQL-only contract.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL synchronous_commit='on';
SET LOCAL plpgsql.check_asserts=on;
\ir jumia_create_claim_fixture.inc.sql

CREATE FUNCTION pg_temp.create_worker_claims() RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_build_object('role','jumia_preflight_worker','jumia_preflight_context','server-duplicate-preflight',
    'iat',t,'exp',t+15,'jti',gen_random_uuid())::text FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) q
$$;
GRANT EXECUTE ON FUNCTION pg_temp.create_worker_claims() TO jumia_preflight_worker;

CREATE FUNCTION pg_temp.expire_create_proof(p_batch uuid,p_proof uuid,p_epoch uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  -- Use only inside a rolled-back savepoint. Age the R3 window coherently;
  -- no ID, source content, grant revision, proof scope or liveness flag changes.
  SET LOCAL session_replication_role='replica';
  UPDATE public.jumia_product_export_batches SET created_at=created_at-interval '31 seconds' WHERE id=p_batch;
  UPDATE jumia_pf.connection_epoch SET established_at=established_at-interval '31 seconds' WHERE epoch_id=p_epoch;
  UPDATE jumia_pf.proof_receipt SET observed_at=observed_at-interval '31 seconds',
    expires_at=expires_at-interval '31 seconds' WHERE id=p_proof;
  UPDATE jumia_pf.shops_observation SET opened_at=opened_at-interval '31 seconds',expires_at=expires_at-interval '31 seconds'
    WHERE kind='accepted-proof' AND target_id=p_batch AND state='recorded';
  UPDATE jumia_pf.destination SET proof_expires_at=proof_expires_at-interval '31 seconds' WHERE batch_id=p_batch;
  UPDATE jumia_pf.reservation SET started=started-interval '31 seconds',completed=completed-interval '31 seconds'
    WHERE batch_id=p_batch;
  SET LOCAL session_replication_role='origin';
  ASSERT EXISTS (SELECT FROM jumia_pf.proof_receipt p JOIN jumia_pf.destination d ON d.proof_receipt_id=p.id
    JOIN jumia_pf.shops_observation o ON o.target_id=d.batch_id AND o.scope=p.scope
    JOIN public.jumia_product_export_batches b ON b.id=d.batch_id
    JOIN jumia_pf.connection_epoch e ON e.epoch_id=p_epoch AND NOT e.invalidated
    JOIN public.jumia_authorizations a ON a.id=d.authorization_id
    WHERE p.id=p_proof AND d.acquired AND NOT d.invalidated AND d.proof_expires_at=p.expires_at
      AND o.opened_at=p.observed_at AND o.expires_at=p.expires_at AND o.grant_revision=a.rotation_version
      AND e.established_at<=b.created_at AND b.created_at<=p.observed_at AND p.expires_at<=clock_timestamp()
      AND a.token_expires_at>clock_timestamp()
      AND (SELECT count(*)=3 FROM jumia_pf.reservation r WHERE r.batch_id=b.id
        AND r.started>=p.observed_at AND r.completed>=r.started AND r.completed<p.expires_at)),
    'only TTL elapsed; coherent recorded R3 proof, grant, and completed reservations remain';
END $$;

DO $claim_contract$
<<claim_test>>
DECLARE
  f pg_temp.create_fixture%ROWTYPE; live_claim jsonb; output jsonb; expected jsonb; frame jsonb;
  wire jsonb; sha text; pack_left jsonb; pack_right jsonb; denial jsonb; mode text;
  grp uuid; sibling_group uuid; original_attempt uuid; receipt jsonb; actor text; expiry_ms bigint; t numeric;
  discovered uuid[]; accepted_set uuid[]; both_packs jsonb; sibling_frame jsonb;
  first_attempt_evidence jsonb; first_quota_evidence jsonb; sibling_attempt uuid;
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  both_packs:=jsonb_build_array(f.pack,f.sibling_pack);
  ASSERT to_regprocedure('jumia_create_private.finalize_create_groups(uuid,uuid,jsonb)') IS NOT NULL,
    'R4 protected all-clear finalizer is installed';
  ASSERT to_regprocedure('jumia_create_private.commit_create_attempt(jsonb)') IS NOT NULL,
    'R4 atomic attempt function is installed';
  FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_preflight_worker',
    'jumia_preflight_proof_writer','jumia_quota_reserver','jumia_credential_loader'] LOOP
    ASSERT NOT has_schema_privilege(actor,'jumia_create_private','USAGE') AND NOT has_function_privilege(actor,
      'jumia_create_private.commit_create_attempt(jsonb)','EXECUTE'),actor||' must not reach private R4';
  END LOOP;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.create_worker_claims(),true);
  live_claim:=public.claim_jumia_export_preflight('production');
  ASSERT live_claim->>'batchId'=f.batch_id::text,'real R3 reservation acquisition';
  ASSERT public.finish_jumia_export_preflight(live_claim,'{"kind":"absent"}'),'first R3 absence';
  RESET SESSION AUTHORIZATION;
  ASSERT jumia_create_private.finalize_create_groups(f.batch_id,f.proof_id,both_packs) IS NULL,
    'mixed not_found/queued is never an all-clear';
  ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id=f.batch_id),
    'mixed preflight must not create even unsent groups';
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  FOR n IN 1..2 LOOP
    PERFORM set_config('request.jwt.claims',pg_temp.create_worker_claims(),true);
    live_claim:=public.claim_jumia_export_preflight('production');
    ASSERT live_claim->>'batchId'=f.batch_id::text AND public.finish_jumia_export_preflight(live_claim,'{"kind":"absent"}'),
      'remaining real R3 absences';
  END LOOP;
  RESET SESSION AUTHORIZATION;

  wire:=(f.pack->>'wireBody')::jsonb;
  pack_left:=f.pack||jsonb_build_object('wireBody',jsonb_set(wire,'{products}',jsonb_build_array(wire#>'{products,0}'))::text);
  pack_right:=f.pack||jsonb_build_object('wireBody',jsonb_set(wire,'{products}',jsonb_build_array(wire#>'{products,1}'))::text);
  FOREACH denial IN ARRAY ARRAY[jsonb_build_array(pack_left,f.sibling_pack),jsonb_build_array(pack_left,pack_right,f.sibling_pack),
    jsonb_build_array(pack_left,pack_left,f.sibling_pack),
    jsonb_build_array(f.pack||'{"businessClientCode":"another-client"}'::jsonb,f.sibling_pack)] LOOP
    ASSERT jumia_create_private.finalize_create_groups(f.batch_id,f.proof_id,denial) IS NULL,
      'partial/split/duplicate/wrong client packing is denied atomically';
    ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id=f.batch_id);
  END LOOP;
  ASSERT jumia_create_private.finalize_create_groups(f.batch_id,gen_random_uuid(),both_packs) IS NULL,
    'an unbound proof cannot finalize';
  BEGIN
    PERFORM pg_temp.expire_create_proof(f.batch_id,f.proof_id,f.epoch_id);
    ASSERT jumia_create_private.finalize_create_groups(f.batch_id,f.proof_id,both_packs) IS NULL,
      'the exact otherwise healthy proof cannot finalize after its TTL';
    ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id=f.batch_id);
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    -- Deterministic interleaving at the category lock boundary: discovery
    -- saw the alternate secondary category; the old accepted one reappears
    -- before membership locking, allowing the original source hash to match.
    UPDATE public.product_categories SET category_id=f.alternate_category_id
      WHERE product_id=f.product_id AND category_id=f.accepted_category_id;
    SELECT array_agg(cid ORDER BY cid) INTO discovered FROM unnest(ARRAY[f.category_id,f.alternate_category_id]) s(cid);
    UPDATE public.product_categories SET category_id=f.accepted_category_id
      WHERE product_id=f.product_id AND category_id=f.alternate_category_id;
    ASSERT (SELECT i.source_version=private.jumia_product_export_source_version_v1(f.merchant_id,f.product_id)
      FROM public.jumia_product_export_batch_items i WHERE i.batch_id=f.batch_id AND i.seller_sku='R4-1'),
      'restored secondary category can match the accepted canonical source hash';
    ASSERT to_regprocedure('jumia_create_private.lock_create_categories(uuid,uuid[],uuid[])') IS NOT NULL,
      'category locking must verify discovery against the frozen membership set';
    ASSERT jumia_create_private.lock_create_categories(f.category_id,ARRAY[f.product_id,f.sibling_product_id],discovered) IS FALSE,
      'a newly discovered accepted category was not locked by the original set';
    SELECT array_agg(cid ORDER BY cid) INTO accepted_set FROM unnest(ARRAY[f.category_id,f.accepted_category_id]) s(cid);
    ASSERT jumia_create_private.lock_create_categories(f.category_id,ARRAY[f.product_id,f.sibling_product_id],accepted_set),
      'an unchanged full category set still passes';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  output:=jumia_create_private.finalize_create_groups(f.batch_id,f.proof_id,both_packs);
  ASSERT jsonb_array_length(output)=2,'two full accepted families produce two independent queued feeds';
  grp:=(output#>>'{0,feedGroupId}')::uuid;
  sibling_group:=(output#>>'{1,feedGroupId}')::uuid;
  ASSERT sibling_group<>grp AND output#>'{1,sellerSkus}'='["R4-3"]'::jsonb AND output#>>'{1,categoryCode}'='1901',
    'second family is preserved in its own category group';
  sha:=encode(sha256(convert_to(f.pack->>'wireBody','UTF8')),'hex');
  SELECT floor(extract(epoch FROM expires_at)*1000)::bigint INTO expiry_ms FROM jumia_pf.proof_receipt WHERE id=f.proof_id;
  SELECT jsonb_build_object('scope',jsonb_build_object('environment','production','merchantId',f.merchant_id,
    'integrationId',f.integration_id,'authorizationId',f.grant_id,'grantRevision','9007199254740993','shopId',f.shop_id,
    'businessClientCode','NG-RETAIL','countryCode','NG','localCurrency','NGN'),'batchId',b.id,'epochId',f.epoch_id,
    'proofId',f.proof_id,'feedGroupId',grp,'attributeSetId',f.attribute_set_id,'categoryCode',1900,
    'requestFingerprint',b.request_fingerprint,'sourceDigest',p.scope->>'sourceDigest','expiresAt',expiry_ms,
    'sellerSkus','["R4-2","R4-1"]'::jsonb,'wireSha256',sha) INTO expected
    FROM public.jumia_product_export_batches b CROSS JOIN jumia_pf.proof_receipt p WHERE b.id=f.batch_id AND p.id=f.proof_id;
  ASSERT output->0=expected,'exact Task 4 metadata and wire digest';
  ASSERT NOT private.jumia_export_group_has_attempt_evidence(f.batch_id,f.merchant_id,grp),
    'finalized membership is not attempted evidence';
  ASSERT (SELECT count(*)=2 FROM jumia_create_private.feed_member WHERE feed_group_id=grp
    AND (seller_sku, parent_sku, variation) IN (('R4-2','R4-1','Blue'),('R4-1','R4-1','Black'))),
    'immutable exact original settlement member projection';
  BEGIN
    UPDATE jumia_create_private.feed_member SET variation='Different' WHERE feed_group_id=grp;
    RAISE EXCEPTION 'original membership must not be rewritten';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  ASSERT jumia_create_private.finalize_create_groups(f.batch_id,f.proof_id,both_packs) IS NULL,
    'finalization cannot create replacement groups';

  FOREACH denial IN ARRAY ARRAY['{"wireSha256":"a"}'::jsonb,'{"sellerSkus":["R4-1","R4-2"]}'::jsonb,
    '{"unexpected":true}'::jsonb,jsonb_build_object('scope',(expected->'scope')||'{"grantRevision":"9007199254740992"}'),
    jsonb_build_object('requestFingerprint',repeat('a',64)),jsonb_build_object('proofId',gen_random_uuid()),
    jsonb_build_object('sourceDigest',repeat('b',64)),jsonb_build_object('epochId',gen_random_uuid()),
    '{"dispatchBefore":0}'::jsonb] LOOP
    frame:=expected||jsonb_build_object('attemptId',gen_random_uuid(),
      'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250)||denial;
    ASSERT jumia_create_private.commit_create_attempt(frame) IS NULL,'non-exact or stale frame must deny';
  END LOOP;
  PERFORM set_config('app.audit_actor_user_id',f.user_id::text,true);
  FOREACH mode IN ARRAY ARRAY['cancel','deactivate','grant-write','entitlement','edit-source','delete-variant','delete-product'] LOOP
    BEGIN
      CASE mode
        WHEN 'cancel' THEN
          PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
          SET LOCAL ROLE authenticated;
          PERFORM public.cancel_jumia_product_export_batch(f.merchant_id,f.batch_id);
          RESET ROLE;
        WHEN 'deactivate' THEN UPDATE public.marketplace_integrations SET is_active=false WHERE id=f.integration_id;
        WHEN 'grant-write' THEN UPDATE public.jumia_authorizations SET rotation_version=rotation_version+1 WHERE id=f.grant_id;
        WHEN 'entitlement' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=f.merchant_id;
        WHEN 'edit-source' THEN UPDATE public.products SET description='Edited' WHERE id=f.product_id;
        WHEN 'delete-variant' THEN DELETE FROM public.product_variants WHERE id=f.variant_id;
        WHEN 'delete-product' THEN DELETE FROM public.products WHERE id=f.product_id;
      END CASE;
      frame:=expected||jsonb_build_object('attemptId',gen_random_uuid(),'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
      ASSERT jumia_create_private.commit_create_attempt(frame) IS NULL,mode||' must deny without admission';
      ASSERT NOT EXISTS (SELECT FROM jumia_create_private.attempt WHERE feed_group_id=grp),mode||' leaves no attempt';
      ASSERT NOT EXISTS (SELECT FROM jumia_quota_private.slots WHERE jti=(frame->>'attemptId')::uuid),mode||' leaves no quota';
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;
  BEGIN
    FOR n IN 1..4 LOOP
      t:=floor(extract(epoch FROM clock_timestamp()));
      ASSERT jumia_quota_private.take_slot(gen_random_uuid(),t,t+2),'real short window slot admitted';
    END LOOP;
    frame:=expected||jsonb_build_object('attemptId',gen_random_uuid(),'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
    ASSERT jumia_create_private.commit_create_attempt(frame) IS NULL,'fifth short-burst request denied';
    ASSERT NOT private.jumia_export_group_has_attempt_evidence(f.batch_id,f.merchant_id,grp),'quota denial is not an attempt';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  original_attempt:=gen_random_uuid();
  frame:=expected||jsonb_build_object('attemptId',original_attempt,'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
  SET LOCAL synchronous_commit='off';
  ASSERT jumia_create_private.commit_create_attempt(frame) IS NULL,'asynchronous durability is not an admission';
  SET LOCAL synchronous_commit='on';
  BEGIN
    frame:=expected||jsonb_build_object('attemptId',original_attempt,'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
    ASSERT jumia_create_private.commit_create_attempt(frame)->>'status'='provisional','statement can succeed before rollback';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  ASSERT NOT EXISTS (SELECT FROM jumia_create_private.attempt WHERE feed_group_id=grp)
    AND NOT EXISTS (SELECT FROM jumia_quota_private.slots WHERE jti=original_attempt)
    AND NOT private.jumia_export_group_has_attempt_evidence(f.batch_id,f.merchant_id,grp),
    'rolling back a provisional attempt atomically removes the changes and quota';
  frame:=expected||jsonb_build_object('attemptId',original_attempt,'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
  receipt:=jumia_create_private.commit_create_attempt(frame);
  ASSERT receipt=jsonb_build_object('status','provisional','frame',frame),'only a provisional statement acknowledgment';
  ASSERT (SELECT a.attempt_id=original_attempt AND a.frame=claim_test.frame AND a.wire_sha256=decode(sha,'hex')
    AND a.created_xid=pg_current_xact_id()
    FROM jumia_create_private.attempt a WHERE feed_group_id=grp),'original handoff survives loss of its statement response';
  BEGIN
    DELETE FROM jumia_create_private.attempt WHERE feed_group_id=grp;
    RAISE EXCEPTION 'original attempt must not be deleted or reset';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  ASSERT private.jumia_export_group_has_attempt_evidence(f.batch_id,f.merchant_id,grp),'R2 recognizes durable pre-send evidence';
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots WHERE jti=original_attempt),'attempt and quota bind atomically';
  ASSERT jumia_create_private.commit_create_attempt(frame) IS NULL,'same acknowledgment can never be reissued';
  ASSERT jumia_create_private.commit_create_attempt(frame||jsonb_build_object('attemptId',gen_random_uuid())) IS NULL,
    'lost acknowledgment cannot create a different attempt for this group';
  ASSERT NOT private.jumia_export_group_has_attempt_evidence(f.batch_id,f.merchant_id,sibling_group),
    'committing one group does not preemptively mark its sibling attempted';
  SELECT to_jsonb(a) INTO STRICT first_attempt_evidence FROM jumia_create_private.attempt a WHERE a.feed_group_id=grp;
  SELECT to_jsonb(s) INTO STRICT first_quota_evidence FROM jumia_quota_private.slots s WHERE s.jti=original_attempt;
  BEGIN
    PERFORM pg_temp.expire_create_proof(f.batch_id,f.proof_id,f.epoch_id);
    sibling_attempt:=gen_random_uuid();
    sibling_frame:=(output->1)||jsonb_build_object('attemptId',sibling_attempt,
      'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
    ASSERT jumia_create_private.commit_create_attempt(sibling_frame) IS NULL,
      'proof expiry between group claims blocks the sibling';
    ASSERT NOT EXISTS (SELECT FROM jumia_create_private.attempt WHERE feed_group_id=sibling_group)
      AND NOT EXISTS (SELECT FROM jumia_quota_private.slots WHERE jti=sibling_attempt)
      AND NOT private.jumia_export_group_has_attempt_evidence(f.batch_id,f.merchant_id,sibling_group),
      'expiry adds neither sibling attempt evidence nor quota charge';
    ASSERT (SELECT to_jsonb(a) FROM jumia_create_private.attempt a WHERE a.feed_group_id=grp)=first_attempt_evidence
      AND (SELECT to_jsonb(s) FROM jumia_quota_private.slots s WHERE s.jti=original_attempt)=first_quota_evidence,
      'denial preserves the first attempt and its quota slot exactly';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    sibling_frame:=(output->1)||jsonb_build_object('attemptId',gen_random_uuid(),
      'dispatchBefore',floor(extract(epoch FROM clock_timestamp())*1000)+250);
    ASSERT jumia_create_private.commit_create_attempt(sibling_frame)=jsonb_build_object('status','provisional','frame',sibling_frame),
      'a still-clear second family can be admitted while the first is unknown';
    ASSERT (SELECT count(*)=2 FROM jumia_create_private.attempt WHERE feed_group_id IN (grp,sibling_group)),
      'independent groups have separate unique attempts';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.cancel_unsent_jumia_product_export_batch_items(f.merchant_id,f.batch_id);
  RESET ROLE;
  ASSERT (SELECT status='submission_unknown' FROM public.jumia_product_export_batch_feeds WHERE id=grp),
    'cancel-unsent preserves ambiguous attempted group';
  ASSERT (SELECT status='cancelled' FROM public.jumia_product_export_batch_feeds WHERE id=sibling_group),
    'cancel-unsent cancels the untouched sibling independently';
END $claim_contract$;
ROLLBACK;
