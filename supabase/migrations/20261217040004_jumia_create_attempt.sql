BEGIN;
-- A statement result is provisional even if every comparison succeeded. A
-- future exclusive adapter may promote only after unambiguous positive COMMIT
-- on this same transaction, never by retry, lookup, or a boolean result.
CREATE FUNCTION jumia_create_private.commit_create_attempt(p_frame jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  started timestamptz:=clock_timestamp(); sampled timestamptz; finished timestamptz; quota_sample timestamptz;
  deadline timestamptz; deadline_ms bigint; quota_iat numeric;
  batch uuid; group_id uuid; proof uuid; nonce uuid; tenant uuid;
  protected jsonb; authority jsonb; sku_list jsonb; affected integer; total integer;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR jsonb_typeof(p_frame) IS DISTINCT FROM 'object' OR octet_length(p_frame::text)>1048576
    OR jsonb_typeof(p_frame->'dispatchBefore') IS DISTINCT FROM 'number'
    OR p_frame->>'dispatchBefore' !~ '^[0-9]{1,16}$'
    OR (p_frame->>'attemptId' COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') IS NOT TRUE
  THEN RETURN NULL; END IF;
  deadline_ms:=(p_frame->>'dispatchBefore')::bigint;
  IF deadline_ms>9007199254740991 OR deadline_ms<=extract(epoch FROM started)*1000
    OR deadline_ms>extract(epoch FROM started+interval '250 milliseconds')*1000 THEN RETURN NULL; END IF;
  deadline:=to_timestamp(deadline_ms::double precision/1000);
  batch:=(p_frame->>'batchId')::uuid;
  group_id:=(p_frame->>'feedGroupId')::uuid;
  nonce:=(p_frame->>'attemptId')::uuid;
  proof:=(p_frame->>'proofId')::uuid;
  IF EXISTS (SELECT FROM jumia_create_private.attempt WHERE feed_group_id=group_id OR attempt_id=nonce) THEN RETURN NULL; END IF;
  authority:=jumia_create_private.lock_create_authority(batch,proof,false);
  IF authority IS NULL THEN RETURN NULL; END IF;
  tenant:=(authority#>>'{scope,merchantId}')::uuid;

  SELECT g.frame INTO protected FROM jumia_create_private.feed_group g
    JOIN public.jumia_product_export_batch_feeds f ON f.id=g.id AND f.batch_id=g.batch_id
    WHERE g.id=group_id AND g.batch_id=batch AND g.proof_id=proof AND f.merchant_id=tenant
      AND f.business_client_code COLLATE "C"=authority#>>'{scope,businessClientCode}' COLLATE "C"
      AND f.jumia_category_code COLLATE "C"=g.frame->>'categoryCode' COLLATE "C" AND f.status='queued'
      AND f.feed_id IS NULL AND f.attempt_token IS NULL AND f.claim_owner IS NULL AND f.claim_deadline IS NULL
      AND f.first_submission_attempt_at IS NULL AND f.last_attempt_at IS NULL AND f.outbound_payload_digest IS NULL;
  IF NOT FOUND OR (protected-ARRAY['feedGroupId','attributeSetId','categoryCode','sellerSkus','wireSha256']) IS DISTINCT FROM authority
    OR p_frame IS DISTINCT FROM (protected||jsonb_build_object('attemptId',nonce,'dispatchBefore',deadline_ms))
    OR deadline_ms>(authority->>'expiresAt')::bigint
    OR EXISTS (SELECT FROM jumia_create_private.attempt WHERE feed_group_id=group_id OR attempt_id=nonce)
    THEN RETURN NULL; END IF;
  SELECT jsonb_agg(m.seller_sku ORDER BY m.ordinal),count(*) INTO sku_list,total
    FROM jumia_create_private.feed_member m JOIN public.jumia_product_export_batch_items i ON i.id=m.item_id
    WHERE m.feed_group_id=group_id AND i.batch_feed_id=group_id AND i.batch_id=batch AND i.merchant_id=tenant
      AND i.submission_status='queued' AND i.duplicate_check_status='not_found'
      AND i.seller_sku COLLATE "C"=m.seller_sku AND i.parent_sku COLLATE "C"=m.parent_sku;
  IF total NOT BETWEEN 1 AND 1000 OR sku_list IS DISTINCT FROM protected->'sellerSkus'
    OR total<>(SELECT count(*) FROM public.jumia_product_export_batch_items WHERE batch_feed_id=group_id)
    THEN RETURN NULL; END IF;

  -- The attempt UUID is also the shared quota JTI. Use DB time for the short
  -- slot; caller input never supplies a quota window. No refund after COMMIT.
  sampled:=clock_timestamp();
  IF sampled<started OR sampled>=deadline OR private.merchant_has_marketplace_sync_v1(tenant,sampled) IS NOT TRUE
    THEN RETURN NULL; END IF;
  quota_iat:=floor(extract(epoch FROM sampled));
  IF jumia_quota_private.take_slot(nonce,quota_iat,quota_iat+2) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  SELECT observed_at INTO STRICT quota_sample FROM jumia_quota_private.bucket WHERE singleton;
  finished:=clock_timestamp();
  IF quota_sample<sampled OR finished<quota_sample OR finished>=deadline THEN RAISE lock_not_available; END IF;

  INSERT INTO jumia_create_private.attempt(feed_group_id,attempt_id,frame,wire_sha256,attempted_at,dispatch_before)
    VALUES(group_id,nonce,p_frame,decode(protected->>'wireSha256','hex'),finished,deadline);
  -- R2's existing cancel/cancel-unsent and deactivation logic must observe
  -- ambiguity at the same instant as the protected attempt and quota charge.
  UPDATE public.jumia_product_export_batch_feeds SET status='submission_unknown',attempt_token=nonce,
    outbound_payload_digest=protected->>'wireSha256',first_submission_attempt_at=finished,last_attempt_at=finished,updated_at=finished
    WHERE id=group_id AND status='queued';
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  UPDATE public.jumia_product_export_batch_items SET submission_status='submission_unknown',updated_at=finished
    WHERE batch_feed_id=group_id AND batch_id=batch AND merchant_id=tenant AND submission_status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>total THEN RAISE lock_not_available; END IF;
  UPDATE public.jumia_product_export_batches SET status='submission_unknown',updated_at=finished
    WHERE id=batch AND merchant_id=tenant;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  sampled:=clock_timestamp();
  IF sampled<finished OR sampled>=deadline OR private.merchant_has_marketplace_sync_v1(tenant,sampled) IS NOT TRUE
    THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('status','provisional','frame',p_frame);
EXCEPTION WHEN lock_not_available OR data_exception OR integrity_constraint_violation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION jumia_create_private.commit_create_attempt(jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer;
COMMIT;
