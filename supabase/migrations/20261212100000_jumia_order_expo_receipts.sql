-- Expo tickets prove ingress, not delivery. Keep both vectors in the immutable
-- registration order of the single bound frame. Never issue another send.
BEGIN;
CREATE TABLE IF NOT EXISTS jumia_order_private.expo_notification_tickets (
  attempt_id uuid PRIMARY KEY REFERENCES jumia_order_private.expo_notification_frame(attempt_id),
  ticket_ids jsonb NOT NULL CHECK (jsonb_typeof(ticket_ids)='array' AND jsonb_array_length(ticket_ids) BETWEEN 1 AND 100),
  recorded_at timestamptz NOT NULL CHECK (isfinite(recorded_at)),
  payload_sha256 text COLLATE "C" NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$')
);
CREATE TABLE IF NOT EXISTS jumia_order_private.expo_notification_receipts (
  attempt_id uuid PRIMARY KEY REFERENCES jumia_order_private.expo_notification_tickets(attempt_id),
  outcomes jsonb NOT NULL CHECK (jsonb_typeof(outcomes)='array' AND jsonb_array_length(outcomes) BETWEEN 1 AND 100),
  confirmed_at timestamptz NOT NULL CHECK (isfinite(confirmed_at))
);
ALTER TABLE jumia_order_private.expo_notification_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.expo_notification_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY expo_tickets_owner_only ON jumia_order_private.expo_notification_tickets
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY expo_receipts_owner_only ON jumia_order_private.expo_notification_receipts
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE TRIGGER keep_expo_tickets BEFORE UPDATE OR DELETE ON jumia_order_private.expo_notification_tickets
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER keep_all_expo_tickets BEFORE TRUNCATE ON jumia_order_private.expo_notification_tickets
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER keep_expo_receipts BEFORE UPDATE OR DELETE ON jumia_order_private.expo_notification_receipts
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER keep_all_expo_receipts BEFORE TRUNCATE ON jumia_order_private.expo_notification_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

-- A null slot was rejected at ingress and can never become an ok receipt.
CREATE FUNCTION jumia_order_private.expo_partition_valid(p_tickets jsonb,p_outcomes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT jsonb_typeof(p_outcomes)='array' AND jsonb_array_length(p_outcomes)=jsonb_array_length(p_tickets)
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(p_outcomes) WITH ORDINALITY x(v,n)
      WHERE x.v<>'"DeviceNotRegistered"'::jsonb AND (x.v<>'"ok"'::jsonb OR p_tickets->(x.n::int-1)='null'::jsonb))
$$;

-- Synthetic confirmation still cannot deliver a bound attempt. Only the
-- exact timestamp of a complete positive partition authorizes its lane write.
CREATE FUNCTION jumia_order_private.lock_expo_positive_delivery(
  p_attempt uuid,p_lease uuid,p_attempted timestamptz,p_delivered timestamptz
) RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
  SELECT EXISTS(SELECT FROM jumia_order_private.expo_notification_frame f
    JOIN jumia_order_private.expo_notification_tickets t USING(attempt_id)
    JOIN jumia_order_private.expo_notification_receipts r USING(attempt_id)
    WHERE f.attempt_id=p_attempt AND f.lease_id=p_lease AND f.bound_at>=p_attempted
      AND t.recorded_at>=f.bound_at AND r.confirmed_at>=t.recorded_at AND r.confirmed_at=p_delivered
      AND jsonb_array_length(t.ticket_ids)=cardinality(f.registration_ids)
      AND jumia_order_private.expo_partition_valid(t.ticket_ids,r.outcomes) AND r.outcomes ? 'ok'
      AND NOT EXISTS(SELECT FROM jumia_order_private.expo_no_reachable_devices d WHERE d.attempt_id=p_attempt)
    FOR SHARE OF f,t,r NOWAIT)
$$;
CREATE OR REPLACE FUNCTION jumia_order_private.guard_expo_frame_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE lease_key uuid; attempted timestamptz;
BEGIN
  IF NOT EXISTS(SELECT FROM jumia_order_private.expo_notification_frame WHERE attempt_id=NEW.attempt_id)
    THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='notification_receipt' THEN
    lease_key:=NEW.attempt_lease_id;
    attempted:=NEW.attempted_at;
  ELSE
    SELECT a.lease_id,a.attempted_at INTO lease_key,attempted
      FROM jumia_order_private.native_oauth_notification_attempt a WHERE a.attempt_id=NEW.attempt_id;
  END IF;
  IF jumia_order_private.lock_expo_positive_delivery(NEW.attempt_id,lease_key,attempted,NEW.delivered_at) IS NOT TRUE
    THEN RAISE lock_not_available; END IF;
  RETURN NEW;
END $$;

-- Reconstruct the frame rather than trusting a caller to supply a claim or
-- recipient subset on recovery. Read under the same lane/merchant/lease locks
-- as bind; a changed active set, token, cache, claim or payload fails closed.
CREATE FUNCTION jumia_order_private.order_expo_receipts(p_action text,p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE s jsonb; ref jsonb; att record; aid uuid; f jumia_order_private.expo_notification_frame;
  t jumia_order_private.expo_notification_tickets; actual jsonb; frame jsonb; devices text[];
  tickets jsonb; outcomes jsonb; sampled timestamptz; finished timestamptz; result jsonb; positive boolean;
BEGIN
  IF p_action NOT IN ('tickets','pending','confirm') OR jsonb_typeof(p_request)<>'object'
    OR octet_length(p_request::text)>32768 OR current_setting('synchronous_commit')<>'on'
    OR current_setting('fsync')<>'on' THEN RETURN NULL; END IF;
  s:=CASE WHEN p_action='tickets' THEN p_request->'claim' ELSE p_request END;
  SELECT * INTO att FROM jumia_order_private.lock_expo_order_attempt(
    (s->>'leaseId')::uuid,s->>'jumiaOrderId',(s->>'canonicalId')::uuid);
  IF NOT FOUND THEN RETURN NULL; END IF;
  aid:=(att.claim->>'attemptId')::uuid;
  ref:=jsonb_build_object('leaseId',att.claim->'leaseId','jumiaOrderId',att.claim->'jumiaOrderId','canonicalId',att.claim->'canonicalId');
  SELECT x.* INTO f FROM jumia_order_private.expo_notification_frame x WHERE x.attempt_id=aid
    AND x.lease_id=(ref->>'leaseId')::uuid AND x.bound_at>=att.attempted FOR SHARE NOWAIT;
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_order_private.expo_no_reachable_devices WHERE attempt_id=aid)
    OR EXISTS(SELECT FROM jumia_order_private.expo_notification_receipts WHERE attempt_id=aid) THEN RETURN NULL; END IF;
  IF p_action='tickets' THEN
    tickets:=p_request->'ticketIds';
    t.payload_sha256:=p_request->>'payloadSha256';
    IF jsonb_typeof(tickets) IS DISTINCT FROM 'array' OR t.payload_sha256 IS NULL
      OR t.payload_sha256 COLLATE "C" !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  ELSE
    SELECT x.* INTO t FROM jumia_order_private.expo_notification_tickets x WHERE x.attempt_id=aid
      AND x.recorded_at>=f.bound_at FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN NULL; END IF;
    tickets:=t.ticket_ids;
    IF p_action='pending' THEN
      IF p_request IS DISTINCT FROM ref THEN RETURN NULL; END IF;
    ELSE
      outcomes:=p_request->'outcomes';
      IF p_request IS DISTINCT FROM ref||jsonb_build_object('nonce',f.nonce,'ticketIds',tickets,'outcomes',outcomes)
        OR jumia_order_private.expo_partition_valid(tickets,outcomes) IS NOT TRUE THEN RETURN NULL; END IF;
    END IF;
  END IF;

  SELECT jsonb_agg(jsonb_build_object('id',x.id,'tokenSha256',encode(sha256(convert_to(x.token,'UTF8')),'hex'))
      ORDER BY array_position(f.registration_ids,x.id)),
    array_agg(substring(x.token COLLATE "C" FROM '^(?:Expo|Exponent)PushToken\[([A-Za-z0-9_-]+)\]$'))
    INTO actual,devices FROM (SELECT p.id,p.token FROM public.push_tokens p
      WHERE p.merchant_id=(att.claim->>'merchantId')::uuid AND p.app_type='admin' AND p.is_active
      ORDER BY p.id LIMIT 101 FOR SHARE NOWAIT) x;
  frame:=jsonb_build_object('claim',att.claim,'payloadSha256',t.payload_sha256,'recipients',actual,'nonce',f.nonce);
  IF sha256(convert_to(frame::text,'UTF8')) IS DISTINCT FROM f.frame_sha256
    OR (p_action='tickets' AND p_request IS DISTINCT FROM frame||jsonb_build_object('ticketIds',tickets))
    OR jsonb_array_length(tickets)<>cardinality(f.registration_ids)
    OR (SELECT count(DISTINCT d COLLATE "C") FROM unnest(devices) d)<>cardinality(f.registration_ids)
    THEN RETURN NULL; END IF;

  -- Opaque ASCII provider IDs only: no registration token bodies, duplicate
  -- tickets, raw errors or all-null vectors (the latter use legacy settle).
  IF EXISTS(SELECT FROM jsonb_array_elements(tickets) x(v) WHERE x.v<>'null'::jsonb AND (
      jsonb_typeof(x.v)<>'string' OR (x.v#>>'{}') COLLATE "C" !~ '^[A-Za-z0-9._~:+/=-]{1,128}$'
      OR EXISTS(SELECT FROM unnest(devices) d WHERE strpos(x.v#>>'{}',d)>0)))
    OR NOT (SELECT count(v)>0 AND count(v)=count(DISTINCT v COLLATE "C") FROM jsonb_array_elements_text(tickets) x(v))
    THEN RETURN NULL; END IF;

  sampled:=clock_timestamp();
  IF sampled<f.bound_at OR sampled<t.recorded_at OR sampled>=att.deadline THEN RETURN NULL; END IF;
  IF p_action='pending' THEN
    result:=ref||jsonb_build_object('status','pending','nonce',f.nonce,'expiresAt',att.claim->'expiresAt','ticketIds',tickets);
  ELSIF p_action='tickets' THEN
    INSERT INTO jumia_order_private.expo_notification_tickets(attempt_id,ticket_ids,recorded_at,payload_sha256)
      VALUES(aid,tickets,sampled,t.payload_sha256) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN NULL; END IF;
    result:=jsonb_build_object('status','pending','nonce',f.nonce);
  ELSE
    INSERT INTO jumia_order_private.expo_notification_receipts(attempt_id,outcomes,confirmed_at)
      VALUES(aid,outcomes,sampled) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN NULL; END IF;
    positive:=outcomes ? 'ok';
    IF NOT positive THEN
      INSERT INTO jumia_order_private.expo_no_reachable_devices(attempt_id,rejected_at) VALUES(aid,sampled);
    ELSIF EXISTS(SELECT FROM jumia_order_private.lease WHERE id=f.lease_id AND oauth_family_id IS NOT NULL) THEN
      INSERT INTO jumia_order_private.native_oauth_notification_delivery(attempt_id,delivered_at) VALUES(aid,sampled);
    ELSE
      UPDATE jumia_order_private.notification_receipt SET delivered_at=sampled
        WHERE attempt_id=aid AND attempt_lease_id=f.lease_id AND delivered_at IS NULL;
    END IF;
    IF NOT FOUND THEN RAISE lock_not_available; END IF;
    result:=jsonb_build_object('status',CASE WHEN positive THEN 'delivered' ELSE 'no-reachable-devices' END,'nonce',f.nonce);
  END IF;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=att.deadline OR floor(extract(epoch FROM finished)*1000)>=(att.claim->>'expiresAt')::bigint
    OR private.merchant_has_marketplace_sync_v1((att.claim->>'merchantId')::uuid,finished) IS NOT TRUE
    THEN RAISE lock_not_available; END IF;
  RETURN result;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

-- Keep the original SA overlap reader, negative settlement and bind guards.
-- The settlement fence runs after taking the same lane locks as tickets.
-- OAuth history retains its full origin traversal and delivery time checks.
DO $wire$
DECLARE edit record; source text;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('jumia_order_private.order_expo_terminal(text,jsonb)'::regprocedure,
     $a$IF p_action NOT IN ('read','bind','settle')$a$,
     $b$IF p_action IN ('tickets','pending','confirm') THEN
    RETURN jumia_order_private.order_expo_receipts(p_action,p_request);
  END IF;
  IF p_action NOT IN ('read','bind','settle')$b$),
    ('jumia_order_private.order_expo_terminal(text,jsonb)'::regprocedure,
     'INSERT INTO jumia_order_private.expo_no_reachable_devices VALUES(aid,sampled)',
     $b$IF EXISTS(SELECT FROM jumia_order_private.expo_notification_tickets WHERE attempt_id=aid) THEN RETURN NULL; END IF;
    INSERT INTO jumia_order_private.expo_no_reachable_devices VALUES(aid,sampled)$b$),
    ('jumia_order_private.find_native_oauth_order_carry_proof_origin(uuid,text)'::regprocedure,
     'ELSIF EXISTS(SELECT FROM jumia_order_private.expo_notification_frame f WHERE f.attempt_id=a.attempt_id) THEN RETURN;',
     $b$ELSIF EXISTS(SELECT FROM jumia_order_private.expo_notification_frame f WHERE f.attempt_id=a.attempt_id)
    AND jumia_order_private.lock_expo_positive_delivery(a.attempt_id,origin.lease_id,a.attempted_at,delivered)
      IS NOT TRUE THEN RETURN;$b$)
  ) edits(target,anchor,replacement) LOOP
    source:=pg_catalog.pg_get_functiondef(edit.target);
    IF cardinality(string_to_array(source,edit.anchor))<>2 THEN RAISE EXCEPTION 'unexpected Expo contract in %',edit.target; END IF;
    EXECUTE replace(source,edit.anchor,edit.replacement);
  END LOOP;
END $wire$;

REVOKE ALL ON TABLE jumia_order_private.expo_notification_tickets,jumia_order_private.expo_notification_receipts
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,
    jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.expo_partition_valid(jsonb,jsonb),
  jumia_order_private.lock_expo_positive_delivery(uuid,uuid,timestamptz,timestamptz),
  jumia_order_private.order_expo_receipts(text,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,
    jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
