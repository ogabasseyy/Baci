-- Disabled R4 settlement storage. The eventual private observer may forward
-- only the actual one-shot POST response after a successful commit, never a
-- candidate feed from provider history. A receipt is not a catalog mapping.
BEGIN;

CREATE TABLE jumia_create_private.create_receipt (
  attempt_id uuid PRIMARY KEY REFERENCES jumia_create_private.attempt(attempt_id),
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  feed_id uuid NOT NULL,
  observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at>observed_at),
  UNIQUE (environment,feed_id)
);
CREATE TABLE jumia_create_private.create_receipt_conflict (
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  feed_id uuid NOT NULL,
  attempt_id uuid NOT NULL REFERENCES jumia_create_private.attempt(attempt_id),
  observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
  PRIMARY KEY (environment,feed_id,attempt_id)
);
CREATE INDEX jumia_create_receipt_conflict_attempt ON jumia_create_private.create_receipt_conflict(attempt_id);
CREATE TABLE jumia_create_private.create_settlement (
  attempt_id uuid PRIMARY KEY REFERENCES jumia_create_private.create_receipt(attempt_id),
  generation bigint NOT NULL DEFAULT 1 CHECK (generation BETWEEN 1 AND 17008),
  lease_until timestamptz NOT NULL CHECK(isfinite(lease_until)),
  checkpoint jsonb NOT NULL DEFAULT '{"stage":"feed","revision":0,"spent":0,"issue":null}'
    CHECK (jsonb_typeof(checkpoint)='object' AND octet_length(checkpoint::text)<=1048576),
  read_request jsonb CHECK (jsonb_typeof(read_request)='object' AND octet_length(read_request::text)<=16384),
  read_started timestamptz,
  read_until timestamptz,
  CHECK ((read_request IS NULL)=(read_until IS NULL) AND (read_request IS NULL)=(read_started IS NULL)),
  CHECK (read_until IS NULL OR (isfinite(read_started) AND isfinite(read_until)
    AND read_until>read_started AND read_until<=read_started+interval '15 seconds'))
);
ALTER TABLE jumia_create_private.create_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_create_private.create_receipt_conflict ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_create_private.create_settlement ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_create_private.create_receipt,jumia_create_private.create_receipt_conflict,
  jumia_create_private.create_settlement FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_quota_reserver,jumia_credential_loader;

CREATE FUNCTION jumia_create_private.pin_create_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  RAISE check_violation USING MESSAGE='Jumia create receipt evidence is append-only';
END $$;
CREATE TRIGGER pin_create_receipt BEFORE UPDATE OR DELETE ON jumia_create_private.create_receipt
  FOR EACH ROW EXECUTE FUNCTION jumia_create_private.pin_create_receipt();
CREATE TRIGGER pin_create_receipt_conflict BEFORE UPDATE OR DELETE ON jumia_create_private.create_receipt_conflict
  FOR EACH ROW EXECUTE FUNCTION jumia_create_private.pin_create_receipt();

-- Resolve authority exclusively from the stored attempt. Keep the R2
-- integration -> batch -> feed order and then pin the R3 authority rows.
-- Unlike sending a new attempt, reading an already observed feed does not
-- require the original short preflight proof to still be within its TTL.
-- Its exact stamped scope, epoch and grant revision must remain valid.
CREATE FUNCTION jumia_create_private.lock_create_observation_scope(p_attempt uuid)
RETURNS timestamptz LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  a jumia_create_private.attempt; s jsonb; b uuid; m uuid; i uuid; g uuid; t timestamptz; token_until timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
  THEN RETURN NULL; END IF;
  SELECT x.* INTO a FROM jumia_create_private.attempt x WHERE x.attempt_id=p_attempt;
  IF NOT FOUND THEN RETURN NULL; END IF;
  s:=a.frame->'scope'; b:=(a.frame->>'batchId')::uuid; m:=(s->>'merchantId')::uuid;
  i:=(s->>'integrationId')::uuid; g:=(s->>'authorizationId')::uuid;
  PERFORM 1 FROM public.marketplace_integrations x WHERE x.id=i AND x.merchant_id=m
    AND x.platform='jumia' AND x.is_active AND x.connection_method='self_authorization'
    AND x.jumia_authorization_id=g AND x.shop_id COLLATE "C"=s->>'shopId'
    AND x.marketplace_key COLLATE "C"=s->>'businessClientCode' AND x.country_code COLLATE "C"='NG'
    AND s->>'countryCode'='NG' AND s->>'localCurrency'='NGN' FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_export_batches x WHERE x.id=b AND x.merchant_id=m AND x.integration_id=i
    AND x.jumia_shop_id COLLATE "C"=s->>'shopId' AND x.business_client_code COLLATE "C"=s->>'businessClientCode'
    AND x.country_code COLLATE "C"='NG' AND x.status<>'cancelled'
    AND x.request_fingerprint COLLATE "C"=a.frame->>'requestFingerprint' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds x WHERE x.id=a.feed_group_id AND x.batch_id=b AND x.merchant_id=m
    AND x.business_client_code COLLATE "C"=s->>'businessClientCode'
    AND x.jumia_category_code COLLATE "C"=a.frame->>'categoryCode'
    AND x.attempt_token=p_attempt AND x.outbound_payload_digest COLLATE "C"=a.frame->>'wireSha256'
    AND x.first_submission_attempt_at IS NOT NULL AND x.status IN ('submission_unknown','completed','failed')
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT x.token_expires_at INTO token_until FROM public.jumia_authorizations x WHERE x.id=g AND x.merchant_id=m
    AND x.rotation_version::text=a.frame#>>'{scope,grantRevision}' FOR SHARE NOWAIT;
  IF NOT FOUND OR isfinite(token_until) IS NOT TRUE THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.batch_connection_epoch x JOIN jumia_pf.connection_epoch e ON e.epoch_id=x.epoch_id
    WHERE x.batch_id=b AND e.epoch_id=(a.frame->>'epochId')::uuid AND NOT e.invalidated
      AND e.integration_id=i AND e.authorization_id=g AND e.merchant_id=m AND e.environment=s->>'environment'
      AND e.shop_id=s->>'shopId' AND e.business_client_code=s->>'businessClientCode' AND e.country_code='NG'
    FOR SHARE OF x,e NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.destination d WHERE d.batch_id=b AND d.authorization_id=g AND d.environment=s->>'environment'
    AND d.acquired AND NOT d.invalidated AND d.proof_receipt_id=(a.frame->>'proofId')::uuid FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants x WHERE x.id=m FOR SHARE NOWAIT;
  t:=clock_timestamp();
  IF NOT FOUND OR t<a.attempted_at OR t>=token_until
    OR private.merchant_has_marketplace_sync_v1(m,t) IS NOT TRUE THEN RETURN NULL; END IF;
  -- Freeze on a clock rollback; never extend a previously expired permit.
  PERFORM 1 FROM jumia_quota_private.bucket WHERE singleton AND observed_at<=t;
  RETURN CASE WHEN FOUND THEN token_until END;
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

-- Serialize receipt arrival, disputes and all checkpoint writes on the same
-- remote identity. A collision on the advisory key only denies progress.
CREATE FUNCTION jumia_create_private.lock_create_receipt_key(p_environment text,p_feed uuid)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT pg_try_advisory_xact_lock(hashtextextended('jumia-create-receipt/'||p_environment||'/'||p_feed::text,0))
$$;

CREATE FUNCTION jumia_create_private.create_receipt_is_disputed(p_attempt uuid,p_environment text,p_feed uuid)
RETURNS boolean LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM jumia_create_private.create_receipt_conflict x WHERE x.attempt_id=p_attempt)
    OR EXISTS (SELECT FROM jumia_create_private.create_receipt_conflict x WHERE x.environment=p_environment AND x.feed_id=p_feed)
$$;

CREATE FUNCTION jumia_create_private.record_create_receipt(p_frame jsonb,p_feed uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  a jumia_create_private.attempt; r jumia_create_private.create_receipt;
  t timestamptz; token_until timestamptz; env text; disputed boolean;
BEGIN
  IF p_feed IS NULL OR jsonb_typeof(p_frame) IS DISTINCT FROM 'object' OR octet_length(p_frame::text)>1048576
    OR p_feed=(p_frame->>'attemptId')::uuid THEN RETURN false; END IF;
  SELECT x.* INTO a FROM jumia_create_private.attempt x WHERE x.attempt_id=(p_frame->>'attemptId')::uuid;
  -- The R4 admission statement is provisional, including when issued in a
  -- subtransaction. Only a visible attempt created by a prior committed
  -- top-level transaction may record a receipt. The adapter must still have
  -- received a positive client-side COMMIT before sending that original POST.
  IF NOT FOUND OR a.frame IS DISTINCT FROM p_frame OR a.created_xid IS NOT DISTINCT FROM pg_current_xact_id_if_assigned()
    OR pg_xact_status(a.created_xid) IS DISTINCT FROM 'committed' THEN RETURN false; END IF;
  token_until:=jumia_create_private.lock_create_observation_scope(a.attempt_id);
  env:=a.frame#>>'{scope,environment}';
  IF token_until IS NULL OR jumia_create_private.lock_create_receipt_key(env,p_feed) IS NOT TRUE THEN RETURN false; END IF;
  t:=clock_timestamp();
  SELECT x.* INTO r FROM jumia_create_private.create_receipt x WHERE x.attempt_id=a.attempt_id;
  disputed:=jumia_create_private.create_receipt_is_disputed(a.attempt_id,env,p_feed);
  IF r.feed_id=p_feed THEN RETURN NOT disputed; END IF;
  -- Pin both implicated identities, even if this attempt already has a
  -- different receipt or the incoming feed has no current owner. A victim
  -- with an attached receipt is fenced by the feed key; future attachments
  -- to it are refused and become sticky for that attempt as well.
  IF disputed OR r.attempt_id IS NOT NULL OR EXISTS (
    SELECT FROM jumia_create_private.create_receipt x WHERE x.environment=env AND x.feed_id=p_feed
  ) THEN
    INSERT INTO jumia_create_private.create_receipt_conflict(environment,feed_id,attempt_id,observed_at)
      VALUES(env,p_feed,a.attempt_id,t) ON CONFLICT DO NOTHING;
    RETURN false;
  END IF;
  IF t<a.attempted_at OR t>=least(a.attempted_at+interval '30 seconds',token_until) THEN RETURN false; END IF;
  INSERT INTO jumia_create_private.create_receipt VALUES(a.attempt_id,env,p_feed,t,least(t+interval '24 hours',token_until));
  INSERT INTO jumia_create_private.create_settlement(attempt_id,lease_until)
    VALUES(a.attempt_id,least(t+interval '2 minutes',token_until));
  UPDATE public.jumia_product_export_batch_feeds x SET feed_id=p_feed::text,updated_at=t
    WHERE x.id=a.feed_group_id AND x.attempt_token=a.attempt_id AND x.feed_id IS NULL AND x.status='submission_unknown';
  IF NOT FOUND OR clock_timestamp()>=least(a.attempted_at+interval '30 seconds',token_until) OR clock_timestamp()<t
    OR private.merchant_has_marketplace_sync_v1((p_frame#>>'{scope,merchantId}')::uuid,clock_timestamp()) IS NOT TRUE
  THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN lock_not_available OR unique_violation OR data_exception THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION jumia_create_private.pin_create_receipt(),
  jumia_create_private.lock_create_observation_scope(uuid),jumia_create_private.record_create_receipt(jsonb,uuid),
  jumia_create_private.lock_create_receipt_key(text,uuid),jumia_create_private.create_receipt_is_disputed(uuid,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
COMMIT;
