BEGIN;

-- Internal exact work snapshot. All public entry points in this schema first
-- pin the original scope and the receipt; no external role can execute them.
CREATE FUNCTION jumia_create_private.create_settlement_snapshot(p_attempt uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT jsonb_build_object('scope',a.frame->'scope','batchId',a.frame->'batchId','epochId',a.frame->'epochId',
    'feedGroupId',a.feed_group_id,'attemptId',a.attempt_id,'feedId',r.feed_id,'generation',w.generation::text,
    'expiresAt',floor(extract(epoch FROM w.lease_until)*1000)::bigint,'items',members.items,'checkpoint',w.checkpoint)
  FROM jumia_create_private.attempt a
  JOIN jumia_create_private.create_receipt r USING(attempt_id)
  JOIN jumia_create_private.create_settlement w USING(attempt_id)
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('itemId',m.item_id,'sellerSku',m.seller_sku,'parentSku',m.parent_sku,
      'variation',m.variation) ORDER BY m.ordinal) AS items
    FROM jumia_create_private.feed_member m WHERE m.feed_group_id=a.feed_group_id
    HAVING count(*) BETWEEN 1 AND 1000
  ) members
  WHERE a.attempt_id=p_attempt
$$;

CREATE FUNCTION jumia_create_private.lock_create_settlement(p_attempt uuid)
RETURNS jumia_create_private.create_settlement LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  live_until timestamptz; r jumia_create_private.create_receipt; w jumia_create_private.create_settlement;
  t timestamptz;
BEGIN
  live_until:=jumia_create_private.lock_create_observation_scope(p_attempt);
  IF live_until IS NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO r FROM jumia_create_private.create_receipt x WHERE x.attempt_id=p_attempt FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF jumia_create_private.lock_create_receipt_key(r.environment,r.feed_id) IS NOT TRUE THEN RETURN NULL; END IF;
  -- This must be a separate statement: take a fresh READ COMMITTED snapshot
  -- after acquiring the feed key so a just-committed dispute cannot be missed.
  IF jumia_create_private.create_receipt_is_disputed(p_attempt,r.environment,r.feed_id) IS NOT FALSE THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds x JOIN jumia_create_private.attempt a ON a.feed_group_id=x.id
    WHERE a.attempt_id=p_attempt AND x.feed_id COLLATE "C"=r.feed_id::text AND x.attempt_token=p_attempt;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT x.* INTO w FROM jumia_create_private.create_settlement x WHERE x.attempt_id=p_attempt FOR UPDATE NOWAIT;
  t:=clock_timestamp();
  IF NOT FOUND OR t<r.observed_at OR t>=least(r.expires_at,live_until) THEN RETURN NULL; END IF;
  RETURN w;
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_create_private.load_create_settlement(p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE w jumia_create_private.create_settlement; t timestamptz; result jsonb;
BEGIN
  w:=jumia_create_private.lock_create_settlement(p_attempt);
  IF w.attempt_id IS NULL THEN RETURN NULL; END IF;
  t:=clock_timestamp();
  IF w.read_until IS NOT NULL AND t<w.read_until THEN RETURN NULL; END IF;
  IF w.read_until IS NOT NULL OR t>=w.lease_until THEN
    -- Lost acknowledgment consumes its budget permanently. Resume at the
    -- exact prior cursor under a fresh generation, never restore spent.
    UPDATE jumia_create_private.create_settlement x SET generation=x.generation+1,
      lease_until=least(t+interval '2 minutes',r.expires_at),read_request=NULL,read_started=NULL,read_until=NULL
      FROM jumia_create_private.create_receipt r WHERE x.attempt_id=p_attempt AND r.attempt_id=p_attempt;
  END IF;
  result:=jumia_create_private.create_settlement_snapshot(p_attempt);
  IF clock_timestamp()>=to_timestamp((result->>'expiresAt')::numeric/1000) THEN RAISE lock_not_available; END IF;
  RETURN result;
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_create_private.expected_create_settlement_read(p_checkpoint jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE row_value jsonb;
BEGIN
  IF p_checkpoint->>'stage'='feed' AND (p_checkpoint->>'spent')::int<3 THEN
    RETURN '{"kind":"feed"}';
  ELSIF p_checkpoint->>'stage'='catalog' AND (p_checkpoint->>'spent')::int<8 THEN
    SELECT value INTO row_value FROM jsonb_array_elements(p_checkpoint->'rows') WITH ORDINALITY q(value,n)
      WHERE value->>'kind'='pending' ORDER BY n LIMIT 1;
    IF FOUND THEN RETURN jsonb_build_object('kind','catalog','sellerSku',row_value->'sellerSku',
      'cursor',p_checkpoint#>'{tokens,-1}'); END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION jumia_create_private.reserve_create_settlement_read(p_work jsonb,p_read jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  attempt uuid; w jumia_create_private.create_settlement; t timestamptz; d timestamptz; issued numeric; c jsonb;
BEGIN
  IF jsonb_typeof(p_work)<>'object' OR octet_length(p_work::text)>2097152 OR octet_length(p_read::text)>16384
  THEN RETURN NULL; END IF;
  attempt:=(p_work->>'attemptId')::uuid;
  w:=jumia_create_private.lock_create_settlement(attempt);
  IF w.attempt_id IS NULL OR w.read_until IS NOT NULL
    OR p_work IS DISTINCT FROM jumia_create_private.create_settlement_snapshot(attempt)
    OR p_read IS DISTINCT FROM jumia_create_private.expected_create_settlement_read(w.checkpoint)
  THEN RETURN NULL; END IF;
  t:=clock_timestamp(); issued:=floor(extract(epoch FROM t));
  d:=least(to_timestamp((p_work->>'expiresAt')::numeric/1000),to_timestamp(issued+15));
  IF d<=t OR jumia_quota_private.take_slot(gen_random_uuid(),issued,issued+15) IS NOT TRUE THEN RETURN NULL; END IF;
  c:=w.checkpoint||jsonb_build_object('revision',(w.checkpoint->>'revision')::int+1,
    'spent',(w.checkpoint->>'spent')::int+1);
  UPDATE jumia_create_private.create_settlement SET checkpoint=c,read_request=p_read,read_started=t,read_until=d
    WHERE attempt_id=attempt;
  IF clock_timestamp()>=d OR clock_timestamp()<t OR private.merchant_has_marketplace_sync_v1(
    (p_work#>>'{scope,merchantId}')::uuid,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('work',jumia_create_private.create_settlement_snapshot(attempt),'read',p_read,
    'readUntil',floor(extract(epoch FROM d)*1000)::bigint);
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_create_private.create_settlement_snapshot(uuid),jumia_create_private.lock_create_settlement(uuid),
  jumia_create_private.load_create_settlement(uuid),jumia_create_private.expected_create_settlement_read(jsonb),
  jumia_create_private.reserve_create_settlement_read(jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
COMMIT;
