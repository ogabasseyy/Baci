-- A negative Expo ticket is not a delivery. Only the complete, index-bound
-- rejection of an already committed, one-shot frame may close its own window.
BEGIN;
CREATE TABLE jumia_order_private.expo_notification_frame (
  attempt_id uuid PRIMARY KEY,
  lease_id uuid NOT NULL REFERENCES jumia_order_private.lease(id),
  nonce uuid NOT NULL UNIQUE,
  frame_sha256 bytea NOT NULL CHECK (octet_length(frame_sha256)=32),
  registration_ids uuid[] NOT NULL CHECK (cardinality(registration_ids) BETWEEN 1 AND 100),
  bound_at timestamptz NOT NULL CHECK (isfinite(bound_at))
);
CREATE TABLE jumia_order_private.expo_no_reachable_devices (
  attempt_id uuid PRIMARY KEY REFERENCES jumia_order_private.expo_notification_frame(attempt_id),
  rejected_at timestamptz NOT NULL CHECK (isfinite(rejected_at))
);
ALTER TABLE jumia_order_private.expo_notification_frame ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.expo_no_reachable_devices ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER keep_expo_frame BEFORE UPDATE OR DELETE ON jumia_order_private.expo_notification_frame
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER keep_all_expo_frames BEFORE TRUNCATE ON jumia_order_private.expo_notification_frame
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER keep_expo_negative BEFORE UPDATE OR DELETE ON jumia_order_private.expo_no_reachable_devices
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER keep_all_expo_negatives BEFORE TRUNCATE ON jumia_order_private.expo_no_reachable_devices
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

-- Both confirmation paths take the merchant/lease latch before writing. A
-- bound provider frame must never also be classified as synthetic delivery.
CREATE FUNCTION jumia_order_private.guard_expo_frame_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF EXISTS(SELECT FROM jumia_order_private.expo_notification_frame WHERE attempt_id=NEW.attempt_id)
    THEN RAISE lock_not_available; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_native_expo_frame BEFORE INSERT ON jumia_order_private.native_oauth_notification_delivery
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_expo_frame_delivery();
CREATE TRIGGER guard_sa_expo_frame BEFORE UPDATE OF delivered_at ON jumia_order_private.notification_receipt
  FOR EACH ROW WHEN (NEW.delivered_at IS NOT NULL) EXECUTE FUNCTION jumia_order_private.guard_expo_frame_delivery();

-- Resolve (never create) the current exact, non-delivered attempt from its
-- own lane. Historical overlaps remain held: an old lease cannot be rebound.
CREATE FUNCTION jumia_order_private.lock_expo_order_attempt(p_lease uuid,p_order text,p_canonical uuid)
RETURNS TABLE(claim jsonb,attempted timestamptz,deadline timestamptz)
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE l jumia_order_private.lease; r jumia_order_private.work_import; m jumia_order_private.member;
  sa jumia_order_private.notification_receipt; oa record; aid uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR octet_length(p_order) NOT BETWEEN 1 AND 256 THEN RETURN; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease AND state='open';
  IF NOT FOUND THEN RETURN; END IF;
  IF l.oauth_family_id IS NOT NULL AND l.authorization_id IS NULL THEN
    SELECT * INTO oa FROM jumia_order_private.lock_native_oauth_order_notification(p_lease,p_order,p_canonical);
    IF NOT FOUND OR oa.attempt_id IS NULL OR oa.delivered_at IS NOT NULL THEN RETURN; END IF;
    aid:=oa.attempt_id; attempted:=oa.attempted_at; deadline:=oa.expires_at;
  ELSIF l.oauth_family_id IS NULL AND l.authorization_id IS NOT NULL THEN
    IF jumia_order_private.lock_work_lease(l.id) IS DISTINCT FROM l OR NOT EXISTS(
      SELECT FROM jumia_order_private.work_window w JOIN jumia_order_private.work_member wm ON wm.window_id=w.id
        WHERE w.id=l.work_window_id AND w.verified_lease_id=l.id AND w.manifest_attested AND wm.order_id=p_order)
      THEN RETURN; END IF;
    SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order
      AND canonical_id=p_canonical FOR SHARE NOWAIT;
    IF NOT FOUND OR jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RETURN; END IF;
    m:=jumia_order_private.work_cache_receipt(l,r);
    IF m.cache_id IS NULL OR NOT EXISTS(SELECT FROM public.jumia_orders WHERE id=m.cache_id AND notification_sent IS FALSE)
      OR EXISTS(SELECT FROM jumia_order_private.work_overlap WHERE window_id=l.work_window_id AND order_id=p_order) THEN RETURN; END IF;
    SELECT * INTO sa FROM jumia_order_private.notification_receipt n WHERE n.attempt_lease_id=l.id
      AND n.environment=l.environment AND n.merchant_id=l.merchant_id AND n.shop_id=l.shop_id
      AND n.marketplace_key=l.marketplace_key AND n.order_id=p_order AND n.baci_order_id=p_canonical
      AND n.delivered_at IS NULL FOR UPDATE NOWAIT;
    IF NOT FOUND OR sa.attempted_at<l.opened_at OR sa.attempt_expires_at>l.expires_at THEN RETURN; END IF;
    aid:=sa.attempt_id; attempted:=sa.attempted_at; deadline:=sa.attempt_expires_at;
  ELSE RETURN;
  END IF;
  IF clock_timestamp()<attempted OR clock_timestamp()>=l.expires_at THEN RETURN; END IF;
  claim:=jsonb_build_object('leaseId',l.id,'canonicalId',p_canonical,'jumiaOrderId',p_order,
    'merchantId',l.merchant_id,'shopId',l.shop_id,'marketplaceKey',l.marketplace_key,
    'environment',l.environment,'attemptId',aid,'expiresAt',floor(extract(epoch FROM deadline)*1000)::bigint);
  RETURN NEXT;
END $$;

-- READ is observational; BIND acknowledges only its own new INSERT and SETTLE
-- only its exact normalized negative evidence. Only hashes/IDs are persisted.
CREATE FUNCTION jumia_order_private.order_expo_terminal(p_action text,p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE s jsonb; ref jsonb; att record; aid uuid; f jumia_order_private.expo_notification_frame;
  ids uuid[]; actual jsonb; expected jsonb; frame jsonb; digest bytea; nonce_id uuid;
  sampled timestamptz; recorded timestamptz; result jsonb;
BEGIN
  IF p_action NOT IN ('read','bind','settle') OR jsonb_typeof(p_request)<>'object' OR octet_length(p_request::text)>32768
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on' THEN RETURN NULL; END IF;
  s:=CASE WHEN p_action='read' THEN p_request ELSE p_request->'claim' END;
  SELECT * INTO att FROM jumia_order_private.lock_expo_order_attempt((s->>'leaseId')::uuid,s->>'jumiaOrderId',(s->>'canonicalId')::uuid);
  IF NOT FOUND THEN RETURN NULL; END IF;
  aid:=(att.claim->>'attemptId')::uuid;
  ref:=jsonb_build_object('leaseId',att.claim->'leaseId','jumiaOrderId',att.claim->'jumiaOrderId','canonicalId',att.claim->'canonicalId');
  IF p_action='read' THEN
    IF p_request IS DISTINCT FROM ref THEN RETURN NULL; END IF;
    SELECT d.rejected_at INTO recorded FROM jumia_order_private.expo_notification_frame x
      JOIN jumia_order_private.expo_no_reachable_devices d USING(attempt_id)
      WHERE x.attempt_id=aid AND x.lease_id=(ref->>'leaseId')::uuid AND x.bound_at>=att.attempted
        AND d.rejected_at>=x.bound_at AND d.rejected_at<att.deadline AND d.rejected_at<=clock_timestamp()
      FOR SHARE OF x,d NOWAIT;
    IF FOUND THEN RETURN ref||'{"status":"no-reachable-devices"}'; END IF;
    RETURN NULL;
  END IF;
  frame:=CASE WHEN p_action='settle' THEN p_request-'rejectedRegistrationIds' ELSE p_request END;
  IF s IS DISTINCT FROM att.claim OR NOT (frame ?& ARRAY['claim','payloadSha256','recipients','nonce'])
    OR frame-ARRAY['claim','payloadSha256','recipients','nonce']<>'{}'::jsonb
    OR jsonb_typeof(frame->'payloadSha256') IS DISTINCT FROM 'string'
    OR (frame->>'payloadSha256') COLLATE "C" !~ '^[0-9a-f]{64}$'
    OR jsonb_typeof(frame->'recipients') IS DISTINCT FROM 'array' OR jsonb_typeof(frame->'nonce') IS DISTINCT FROM 'string'
    THEN RETURN NULL; END IF;
  nonce_id:=(frame->>'nonce')::uuid;
  IF frame->>'nonce' IS DISTINCT FROM nonce_id::text OR nonce_id IN ('00000000-0000-0000-0000-000000000000',
    'ffffffff-ffff-ffff-ffff-ffffffffffff') OR jsonb_array_length(frame->'recipients') NOT BETWEEN 1 AND 100 THEN RETURN NULL; END IF;
  SELECT array_agg((x.v->>'id')::uuid ORDER BY x.n),jsonb_agg(x.v ORDER BY (x.v->>'id')::uuid) INTO ids,expected
    FROM jsonb_array_elements(frame->'recipients') WITH ORDINALITY x(v,n);
  -- Compare the whole active admin set, not an arbitrary subset of caller IDs.
  SELECT jsonb_agg(jsonb_build_object('id',x.id,'tokenSha256',encode(sha256(convert_to(x.token,'UTF8')),'hex')) ORDER BY x.id)
    INTO actual FROM (SELECT t.id,t.token FROM public.push_tokens t WHERE t.merchant_id=(s->>'merchantId')::uuid
      AND t.app_type='admin' AND t.is_active ORDER BY t.id LIMIT 101 FOR SHARE NOWAIT) x;
  IF expected IS DISTINCT FROM actual THEN RETURN NULL; END IF;
  digest:=sha256(convert_to(frame::text,'UTF8'));
  sampled:=clock_timestamp();
  IF sampled<att.attempted OR sampled>=att.deadline THEN RETURN NULL; END IF;
  IF p_action='bind' THEN
    INSERT INTO jumia_order_private.expo_notification_frame VALUES(aid,(s->>'leaseId')::uuid,nonce_id,digest,ids,sampled)
      ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN NULL; END IF;
    result:=jsonb_build_object('status','bound','nonce',nonce_id);
  ELSE
    SELECT * INTO f FROM jumia_order_private.expo_notification_frame x WHERE x.attempt_id=aid AND x.nonce=nonce_id
      AND x.lease_id=(s->>'leaseId')::uuid AND x.frame_sha256=digest AND x.registration_ids=ids
      AND x.bound_at>=att.attempted AND x.bound_at<=sampled FOR SHARE NOWAIT;
    IF NOT FOUND OR p_request->'rejectedRegistrationIds' IS DISTINCT FROM to_jsonb(f.registration_ids) THEN RETURN NULL; END IF;
    INSERT INTO jumia_order_private.expo_no_reachable_devices VALUES(aid,sampled) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN NULL; END IF;
    result:=jsonb_build_object('status','no-reachable-devices','nonce',nonce_id);
  END IF;
  IF clock_timestamp()<sampled OR clock_timestamp()>=att.deadline
    OR private.merchant_has_marketplace_sync_v1((s->>'merchantId')::uuid,clock_timestamp()) IS NOT TRUE
    THEN RAISE lock_not_available; END IF;
  RETURN result;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

-- Only these two current-window checks admit the distinct negative outcome.
-- Exact anchor count prevents patching an unexpected definition. Historical
-- carry and delivered-only functions are deliberately unchanged (hold).
DO $patch$
DECLARE target regprocedure; source text; anchor text; replacement text;
BEGIN
  FOR target,anchor,replacement IN SELECT * FROM (VALUES
    ('jumia_order_private.work_member_status(jumia_order_private.lease,text)'::regprocedure,
     'OR n.delivered_at IS NULL OR n.delivered_at>clock_timestamp()',
     $sa$OR (n.delivered_at IS NULL AND jumia_order_private.order_expo_terminal('read',jsonb_build_object(
        'leaseId',l.id,'jumiaOrderId',p_order,'canonicalId',r.canonical_id)) IS NULL) OR n.delivered_at>clock_timestamp()$sa$),
    ('jumia_order_private.finish_native_oauth_order_window(uuid,timestamptz)'::regprocedure,
     'ELSIF jumia_order_private.native_oauth_order_notification_delivered(l.id,m->>''order_id'',canonical) IS NOT TRUE',
     $oa$ELSIF jumia_order_private.native_oauth_order_notification_delivered(l.id,m->>'order_id',canonical) IS NOT TRUE
      AND jumia_order_private.order_expo_terminal('read',jsonb_build_object('leaseId',l.id,
        'jumiaOrderId',m->>'order_id','canonicalId',canonical)) IS NULL$oa$)
  ) t(f,a,r) LOOP
    source:=pg_catalog.pg_get_functiondef(target);
    IF cardinality(string_to_array(source,anchor))<>2 THEN RAISE EXCEPTION 'unexpected Expo completion predicate in %',target; END IF;
    EXECUTE replace(source,anchor,replacement);
  END LOOP;
END $patch$;

REVOKE ALL ON TABLE jumia_order_private.expo_notification_frame,jumia_order_private.expo_no_reachable_devices
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,
    jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.lock_expo_order_attempt(uuid,text,uuid),
  jumia_order_private.order_expo_terminal(text,jsonb),jumia_order_private.guard_expo_frame_delivery()
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,
    jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
