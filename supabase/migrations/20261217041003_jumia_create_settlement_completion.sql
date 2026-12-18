BEGIN;

-- A caller may describe why it held a read, but may not designate any
-- rejected, matched, or created row. Even a hold transition is recomputed
-- from the original members and the already-durable checkpoint.
CREATE FUNCTION jumia_create_private.derive_create_hold_checkpoint(p_work jsonb,p_proposed jsonb,p_had_read boolean)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c jsonb:=p_work->'checkpoint'; spent integer; rev integer; why text; rows jsonb; pending jsonb; idx integer; path text[];
BEGIN
  spent:=(c->>'spent')::int; rev:=(c->>'revision')::int+1;
  IF c->>'stage'='feed' THEN
    IF p_had_read AND spent<3 THEN
      why:=p_proposed->>'issue';
      IF (why IN ('feed-unavailable','feed-invalid','feed-not-terminal','feed-incomplete','feed-unsupported')) IS NOT TRUE
      THEN RETURN NULL; END IF;
      RETURN c||jsonb_build_object('revision',rev,'issue',why);
    END IF;
    IF p_had_read THEN
      why:=p_proposed#>>'{rows,0,reason}';
      IF (why IN ('feed-unavailable','feed-invalid','feed-not-terminal','feed-incomplete','feed-unsupported')) IS NOT TRUE
      THEN RETURN NULL; END IF;
    ELSE
      IF spent<>3 THEN RETURN NULL; END IF;
      why:=coalesce(c->>'issue','read-budget');
    END IF;
    SELECT jsonb_agg(jsonb_build_object('kind','unresolved','itemId',i.value->'itemId','sellerSku',i.value->'sellerSku',
      'reason',why,'feedProductId',NULL) ORDER BY i.n) INTO rows
    FROM jsonb_array_elements(p_work->'items') WITH ORDINALITY i(value,n);
    RETURN jumia_create_private.advance_create_settlement(p_work,rows);
  ELSIF c->>'stage'<>'catalog' THEN RETURN NULL; END IF;
  IF p_had_read AND spent<8 AND p_proposed=c||jsonb_build_object('revision',rev) THEN RETURN p_proposed; END IF;
  SELECT q.value,(q.n-1)::int INTO pending,idx FROM jsonb_array_elements(c->'rows') WITH ORDINALITY q(value,n)
    WHERE q.value->>'kind'='pending' ORDER BY q.n LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  path:=ARRAY[idx::text];
  IF p_had_read THEN
    why:=p_proposed#>>ARRAY['rows',idx::text,'reason'];
    IF (why IN ('catalog-invalid','catalog-conflict','catalog-incomplete') OR (why='catalog-unavailable' AND spent=8))
      IS NOT TRUE THEN RETURN NULL; END IF;
  ELSE
    IF spent<>8 THEN RETURN NULL; END IF;
    why:='read-budget';
  END IF;
  rows:=jsonb_set(c->'rows',path,pending||jsonb_build_object('kind','unresolved','reason',why));
  RETURN jumia_create_private.advance_create_settlement(p_work,rows);
END $$;

-- Project only display states on the exact R2 members. Keep the original
-- attempt/digest, all duplicate reservations and unresolved items untouched.
CREATE FUNCTION jumia_create_private.project_create_settlement(p_work jsonb,p_checkpoint jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  k uuid:=(p_work->>'feedGroupId')::uuid; b uuid:=(p_work->>'batchId')::uuid;
  m uuid:=(p_work#>>'{scope,merchantId}')::uuid; t timestamptz:=clock_timestamp();
  n integer; all_done boolean; any_created boolean; any_other boolean; cancelled integer;
BEGIN
  IF p_checkpoint->>'stage'='feed' THEN RETURN true; END IF;
  PERFORM 1 FROM public.jumia_product_export_batch_items x
    WHERE x.batch_feed_id=k AND x.batch_id=b AND x.merchant_id=m ORDER BY x.id FOR UPDATE NOWAIT;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>jsonb_array_length(p_checkpoint->'rows') OR EXISTS (
    SELECT FROM jsonb_array_elements(p_checkpoint->'rows') r(value)
    LEFT JOIN public.jumia_product_export_batch_items x ON x.id=(r.value->>'itemId')::uuid AND x.batch_feed_id=k
      AND x.batch_id=b AND x.merchant_id=m AND x.seller_sku COLLATE "C"=r.value->>'sellerSku'
    WHERE x.id IS NULL OR (x.submission_status<>'submission_unknown' AND NOT (
      (r.value->>'kind'='rejected' AND x.submission_status='failed') OR
      (r.value->>'kind'='created' AND x.submission_status='completed')))
  ) THEN RETURN false; END IF;
  UPDATE public.jumia_product_export_batch_items x SET submission_status=CASE r.value->>'kind'
    WHEN 'rejected' THEN 'failed' ELSE 'completed' END,updated_at=t
    FROM jsonb_array_elements(p_checkpoint->'rows') r(value)
    WHERE x.id=(r.value->>'itemId')::uuid AND x.batch_feed_id=k AND x.batch_id=b AND x.merchant_id=m
      AND x.submission_status='submission_unknown' AND r.value->>'kind' IN ('rejected','created');
  IF p_checkpoint->>'stage'<>'finished' OR EXISTS(
    SELECT FROM jsonb_array_elements(p_checkpoint->'rows') r WHERE r->>'kind'='unresolved') THEN RETURN true; END IF;
  UPDATE public.jumia_product_export_batch_feeds x SET status=CASE WHEN EXISTS (
      SELECT FROM jsonb_array_elements(p_checkpoint->'rows') r WHERE r->>'kind'='created') THEN 'completed' ELSE 'failed' END,
    updated_at=t WHERE x.id=k AND x.batch_id=b AND x.merchant_id=m AND x.status='submission_unknown'
      AND x.attempt_token=(p_work->>'attemptId')::uuid AND x.feed_id COLLATE "C"=p_work->>'feedId';
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT bool_and(x.submission_status IN ('completed','failed','cancelled')),bool_or(x.submission_status='completed'),
    bool_or(x.submission_status IN ('failed','cancelled')),count(*) FILTER (WHERE x.submission_status='cancelled')
    INTO all_done,any_created,any_other,cancelled FROM public.jumia_product_export_batch_items x
    WHERE x.batch_id=b AND x.merchant_id=m;
  IF all_done THEN
    UPDATE public.jumia_product_export_batches x SET status=CASE
      WHEN NOT any_created THEN 'failed' WHEN any_other THEN 'partial' ELSE 'completed' END,
      cancelled_items=cancelled,updated_at=t WHERE x.id=b AND x.merchant_id=m AND x.status='submission_unknown';
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION jumia_create_private.complete_create_settlement_read(p_expected jsonb,p_checkpoint jsonb,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  attempt uuid; w jumia_create_private.create_settlement; observed jsonb;
  stage text; t timestamptz; expiry timestamptz;
BEGIN
  IF jsonb_typeof(p_expected) IS DISTINCT FROM 'object' OR jsonb_typeof(p_checkpoint) IS DISTINCT FROM 'object'
    OR octet_length(p_expected::text)>2097152 OR octet_length(p_checkpoint::text)>1048576
    OR octet_length(p_evidence::text)>1048576 THEN RETURN NULL; END IF;
  attempt:=(p_expected->>'attemptId')::uuid;
  w:=jumia_create_private.lock_create_settlement(attempt);
  IF w.attempt_id IS NULL OR p_expected IS DISTINCT FROM jumia_create_private.create_settlement_snapshot(attempt)
  THEN RETURN NULL; END IF;
  stage:=w.checkpoint->>'stage'; t:=clock_timestamp();
  expiry:=least(w.read_until,to_timestamp((p_expected->>'expiresAt')::numeric/1000));
  IF stage NOT IN ('feed','catalog') OR t>=expiry OR (w.read_started IS NOT NULL AND t<w.read_started) THEN RETURN NULL; END IF;
  IF p_evidence IS NULL THEN
    observed:=jumia_create_private.derive_create_hold_checkpoint(p_expected,p_checkpoint,w.read_until IS NOT NULL);
  ELSIF w.read_until IS NOT NULL AND stage='feed' AND w.read_request='{"kind":"feed"}'::jsonb THEN
    observed:=jumia_create_private.derive_create_feed_checkpoint(p_expected,p_evidence);
  ELSIF w.read_until IS NOT NULL AND stage='catalog'
    AND w.read_request IS NOT DISTINCT FROM jumia_create_private.expected_create_settlement_read(
      w.checkpoint||jsonb_build_object('spent',(w.checkpoint->>'spent')::int-1)) THEN
    observed:=jumia_create_private.derive_create_catalog_checkpoint(p_expected,p_evidence);
  END IF;
  IF observed IS NULL OR p_checkpoint IS DISTINCT FROM observed THEN RETURN NULL; END IF;
  IF jumia_create_private.project_create_settlement(p_expected,observed) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  UPDATE jumia_create_private.create_settlement SET checkpoint=observed,read_request=NULL,read_started=NULL,read_until=NULL
    WHERE attempt_id=attempt;
  -- Crossing the read/authorization or live entitlement fence rolls back
  -- both checkpoint and projections. The original read budget remains spent.
  IF clock_timestamp()>=expiry OR clock_timestamp()<t OR private.merchant_has_marketplace_sync_v1(
    (p_expected#>>'{scope,merchantId}')::uuid,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('attemptId',attempt,'feedId',p_expected->'feedId','generation',w.generation::text,
    'revision',observed->'revision');
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_create_private.derive_create_hold_checkpoint(jsonb,jsonb,boolean),
  jumia_create_private.project_create_settlement(jsonb,jsonb),jumia_create_private.complete_create_settlement_read(jsonb,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
COMMIT;
