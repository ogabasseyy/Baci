-- Owner-only fresh OAuth order evidence and independent first coverage floor.
-- No lease, attestation, import, notification, or dispatch authority is issued.
BEGIN;

CREATE FUNCTION jumia_order_private.read_native_oauth_order_observation(p_id uuid,p_scope jsonb)
RETURNS TABLE(expires_at timestamptz,integration_stamp text,grant_stamp text,order_countries jsonb)
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  m uuid; i uuid; shop text; proof jsonb; observed_at timestamptz; sampled timestamptz;
  history jumia_order_private.native_oauth_order_authority; current_revision bigint; enrolled_revision bigint;
BEGIN
  IF jsonb_typeof(p_scope) IS DISTINCT FROM 'object' OR octet_length(p_scope::text)>2048
    OR p_scope->>'connectionType' IS DISTINCT FROM 'oauth'
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('transaction_read_only')<>'off' THEN RETURN; END IF;
  m:=(p_scope->>'merchantId')::uuid;
  IF m IS NULL OR jumia_order_private.lock_order_source_rows(m) IS NOT TRUE THEN RETURN; END IF;

  -- The common latch pins the bounded sibling set before the exact 183000
  -- read takes its integration, family and sealed observation locks.
  proof:=jumia_operational_private.read_observation(p_id,p_scope);
  IF proof IS NULL THEN RETURN; END IF;
  i:=(p_scope->>'integrationId')::uuid; shop:=p_scope->>'shopId';
  current_revision:=(p_scope->>'grantRevision')::bigint;
  SELECT * INTO history FROM jumia_order_private.native_oauth_order_authority a WHERE a.integration_id=i;
  IF NOT FOUND OR p_id=history.observation_id OR (p_scope-'grantRevision')<>(history.scope-'grantRevision')
    OR proof->'orderCountries' IS DISTINCT FROM history.order_countries THEN RETURN; END IF;

  PERFORM FROM public.marketplace_integrations x WHERE x.id=i AND x.merchant_id=m
    AND jsonb_typeof(x.sync_config)='object'
    AND (NOT x.sync_config ? 'orders' OR x.sync_config->'orders'='true'::jsonb);
  IF NOT FOUND THEN RETURN; END IF;
  IF EXISTS(SELECT FROM public.marketplace_integrations x WHERE x.merchant_id=m AND x.id<>i
    AND x.platform='jumia' AND x.is_active AND lower(btrim(x.shop_id) COLLATE "C")=shop COLLATE "C")
    THEN RETURN; END IF;

  SELECT o.integration_stamp,o.grant_stamp INTO integration_stamp,grant_stamp
    FROM jumia_operational_private.observation o WHERE o.id=p_id AND o.scope=p_scope AND o.evidence=proof;
  IF NOT FOUND OR integration_stamp<>history.integration_stamp THEN RETURN; END IF;
  enrolled_revision:=(history.scope->>'grantRevision')::bigint;
  IF enrolled_revision IS NULL OR current_revision<enrolled_revision THEN RETURN; END IF;
  IF current_revision=enrolled_revision THEN
    IF grant_stamp<>history.grant_stamp THEN RETURN; END IF;
  ELSE
    -- 172000 increments only after confirming the original attempt, within
    -- the same non-reusable family ID. Require the receipt for this exact
    -- current revision; no token/envelope equality is a lineage check.
    PERFORM FROM jumia_oauth_private.family f
      JOIN jumia_oauth_private.refresh_attempt a ON a.family_id=f.id AND a.revision=current_revision-1
        AND a.confirmed_at=f.revision_at
      JOIN jumia_oauth_private.verified_refresh r ON r.claim_id=a.claim_id AND r.token_expires_at=f.token_expires_at
      WHERE f.id=(p_scope->>'familyId')::uuid AND f.revision=current_revision AND f.pending_claim_id IS NULL
      FOR SHARE OF a,r NOWAIT;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;

  order_countries:=proof->'orderCountries';
  observed_at:='epoch'::timestamptz+(proof->>'observedAt')::bigint*interval '1 millisecond';
  expires_at:='epoch'::timestamptz+(proof->>'expiresAt')::bigint*interval '1 millisecond';
  sampled:=clock_timestamp();
  -- 183000 checks entitlement at its own sample, but the sealed expiry is
  -- capped by credential/permit expiry, not by the merchant's plan deadline.
  IF sampled<observed_at OR sampled>=expires_at
    OR private.merchant_has_marketplace_sync_v1(m,sampled) IS NOT TRUE THEN RETURN; END IF;
  RETURN NEXT;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN;
END $$;

CREATE FUNCTION jumia_order_private.enroll_native_oauth_order_checkpoint(p_scope jsonb,p_observation uuid,p_floor timestamptz)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE m uuid; i uuid; observed record; sampled timestamptz; floor_sampled timestamptz; finished timestamptz;
BEGIN
  IF p_floor IS NULL OR NOT isfinite(p_floor) OR p_floor<'epoch'::timestamptz
    OR p_floor<>date_trunc('second',p_floor) OR p_floor>=clock_timestamp() THEN RETURN false; END IF;
  SELECT * INTO observed FROM jumia_order_private.read_native_oauth_order_observation(p_observation,p_scope);
  IF NOT FOUND THEN RETURN false; END IF;
  m:=(p_scope->>'merchantId')::uuid;
  i:=(p_scope->>'integrationId')::uuid;
  -- The source latch serializes the supported issuers. Do not acquire
  -- window/lease row locks after it, or adopt any legacy effects/cursor.
  IF EXISTS(SELECT FROM jumia_order_private.native_checkpoint WHERE integration_id=i)
    OR EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=i AND finished_at IS NULL AND superseded_by IS NULL)
    OR EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i AND state='open')
    OR EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=p_observation)
    THEN RETURN false; END IF;

  sampled:=clock_timestamp();
  IF p_floor>=sampled OR sampled>=observed.expires_at
    OR private.merchant_has_marketplace_sync_v1(m,sampled) IS NOT TRUE THEN RETURN false; END IF;
  INSERT INTO jumia_order_private.native_observation_use(observation_id,integration_stamp,grant_stamp)
    VALUES(p_observation,observed.integration_stamp,observed.grant_stamp);
  floor_sampled:=clock_timestamp();
  IF floor_sampled<sampled OR floor_sampled>=observed.expires_at
    OR private.merchant_has_marketplace_sync_v1(m,floor_sampled) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  INSERT INTO jumia_order_private.native_checkpoint(integration_id,scope,enrollment_observation_id,first_floor)
    VALUES(i,p_scope,p_observation,p_floor);
  finished:=clock_timestamp();
  IF finished<floor_sampled OR finished>=observed.expires_at
    OR private.merchant_has_marketplace_sync_v1(m,finished) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.read_native_oauth_order_observation(uuid,jsonb),
  jumia_order_private.enroll_native_oauth_order_checkpoint(jsonb,uuid,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.read_native_oauth_order_observation(uuid,jsonb) IS
  'Revalidate distinct current sealed evidence against immutable OAuth order enrollment; never grants a lease or adopts prior effects.';
COMMENT ON FUNCTION jumia_order_private.enroll_native_oauth_order_checkpoint(jsonb,uuid,timestamptz) IS
  'Consumes a fresh OAuth observation to store an explicit first floor without advancing the independent completed cursor.';
COMMIT;
