-- Dormant owner-only, observed Self Authorization order coverage. The public
-- workers, legacy cursor, jobs, signing and provider transport are unchanged.
BEGIN;
-- Retain consumed nonce IDs even after an expired /shops observation is purged.
-- A generation must already have its exact use when validated by lock_scope.
CREATE TABLE jumia_order_private.native_observation_use (
  observation_id uuid PRIMARY KEY,
  lease_id uuid UNIQUE REFERENCES jumia_order_private.lease(id) DEFERRABLE INITIALLY DEFERRED,
  integration_stamp text NOT NULL,
  grant_stamp text NOT NULL,
  prior_completed_lease_id uuid
);
CREATE TABLE jumia_order_private.native_checkpoint (
  integration_id uuid PRIMARY KEY,
  scope jsonb NOT NULL CHECK (jsonb_typeof(scope)='object' AND octet_length(scope::text)<=2048),
  enrollment_observation_id uuid NOT NULL UNIQUE REFERENCES jumia_order_private.native_observation_use(observation_id),
  first_floor timestamptz NOT NULL CHECK (isfinite(first_floor) AND first_floor>='epoch'::timestamptz
    AND first_floor=date_trunc('second',first_floor)),
  completed_cursor timestamptz CHECK (isfinite(completed_cursor) AND completed_cursor>first_floor
    AND completed_cursor=date_trunc('second',completed_cursor)),
  completed_lease_id uuid UNIQUE REFERENCES jumia_order_private.lease(id),
  CHECK ((completed_cursor IS NULL)=(completed_lease_id IS NULL))
);
ALTER TABLE jumia_order_private.native_observation_use ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.native_checkpoint ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION jumia_order_private.guard_native_coverage() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='native_checkpoint' AND TG_OP='UPDATE'
    AND (to_jsonb(NEW)-ARRAY['completed_cursor','completed_lease_id'])
      =(to_jsonb(OLD)-ARRAY['completed_cursor','completed_lease_id']) THEN RETURN NEW; END IF;
  RAISE check_violation;
END $$;
CREATE TRIGGER jumia_guard_native_checkpoint BEFORE UPDATE OR DELETE ON jumia_order_private.native_checkpoint
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_guard_native_observation_use BEFORE UPDATE OR DELETE ON jumia_order_private.native_observation_use
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_checkpoint BEFORE TRUNCATE ON jumia_order_private.native_checkpoint
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_observation_use BEFORE TRUNCATE ON jumia_order_private.native_observation_use
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

-- Reuse the scheduler's merchant + ordered sibling latch. When a window is
-- involved, its lock and then its active lease lock precede this latch. Take
-- this before reading a native observation; do not upgrade observation SHARE
-- locks while another issuer is using the same merchant.
CREATE FUNCTION jumia_order_private.lock_order_source_rows(p_merchant uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE locked_count integer;
BEGIN
  PERFORM FROM public.merchants WHERE id=p_merchant FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM public.marketplace_integrations WHERE merchant_id=p_merchant ORDER BY id LIMIT 33 FOR SHARE NOWAIT;
  GET DIAGNOSTICS locked_count=ROW_COUNT;
  RETURN locked_count<=32;
END $$;

-- Raw /shops rows, permit IDs, non-NG and OAuth observations are not order
-- authority here. 183000 locks and validates the exact source and sealed
-- physical observation before this projection can be returned.
CREATE FUNCTION jumia_order_private.read_native_order_observation(p_id uuid,p_scope jsonb)
RETURNS TABLE(expires_at timestamptz,integration_stamp text,grant_stamp text)
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE proof jsonb;
BEGIN
  IF p_scope->>'connectionType' IS DISTINCT FROM 'self_authorization'
    OR p_scope->>'countryCode' IS DISTINCT FROM 'NG' THEN RETURN; END IF;
  proof:=jumia_operational_private.read_observation(p_id,p_scope);
  IF proof IS NULL OR proof->'orderCountries' IS DISTINCT FROM '["NG"]'::jsonb THEN RETURN; END IF;
  expires_at:='epoch'::timestamptz+(proof->>'expiresAt')::bigint*interval '1 millisecond';
  SELECT o.integration_stamp,o.grant_stamp INTO integration_stamp,grant_stamp
    FROM jumia_operational_private.observation o WHERE o.id=p_id;
  IF NOT FOUND OR clock_timestamp()>=expires_at THEN RETURN; END IF;
  RETURN NEXT;
END $$;

-- Preserve the old storage fence for unenrolled scopes. Enrolled scopes must
-- use their private generation and checkpoint; an unchanged legacy caller
-- does not have the observation use needed to create, renew, or use a lease.
CREATE OR REPLACE FUNCTION jumia_order_private.lock_scope(l jumia_order_private.lease) RETURNS timestamptz
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE grant_expiry timestamptz; c jumia_order_private.native_checkpoint; use_row jumia_order_private.native_observation_use;
  observed record;
BEGIN
  IF l.state<>'open' OR l.prior_cursor IS NULL OR clock_timestamp() NOT BETWEEN l.opened_at AND l.expires_at THEN RETURN NULL; END IF;
  IF jumia_order_private.lock_order_source_rows(l.merchant_id) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO c FROM jumia_order_private.native_checkpoint WHERE integration_id=l.integration_id FOR SHARE NOWAIT;
  IF FOUND THEN
    IF l.work_window_id IS NULL OR l.prior_cursor IS DISTINCT FROM coalesce(c.completed_cursor,c.first_floor)
      OR c.scope IS DISTINCT FROM jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'shopId',l.shop_id,
        'environment',l.environment,'connectionType','self_authorization','authorizationId',l.authorization_id,
        'grantRevision',l.revision::text,'countryCode',l.country_code,'marketplaceKey',l.marketplace_key) THEN RETURN NULL; END IF;
    SELECT * INTO use_row FROM jumia_order_private.native_observation_use WHERE lease_id=l.id FOR SHARE NOWAIT;
    IF NOT FOUND OR use_row.prior_completed_lease_id IS DISTINCT FROM c.completed_lease_id THEN RETURN NULL; END IF;
  END IF;
  PERFORM FROM public.marketplace_integrations i WHERE i.id=l.integration_id AND i.merchant_id=l.merchant_id
    AND i.xmin=l.integration_xmin AND i.platform='jumia' AND i.is_active AND i.connection_method='self_authorization'
    AND i.jumia_authorization_id=l.authorization_id AND i.shop_id=l.shop_id AND i.marketplace_key=l.marketplace_key AND i.country_code=l.country_code
    AND (c.integration_id IS NOT NULL OR i.last_sync_at IS NOT DISTINCT FROM l.prior_cursor) AND i.sync_config=l.prior_config
    AND (NOT i.sync_config ? 'orders' OR i.sync_config->'orders'='true'::jsonb) FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- The orders API cannot attribute a shop's orders to a business client.
  -- Compare across grants; an unknown country can overlap this country.
  IF EXISTS(SELECT FROM public.marketplace_integrations i WHERE i.id<>l.integration_id AND i.merchant_id=l.merchant_id
    AND i.is_active AND i.platform='jumia' AND i.shop_id=l.shop_id
    AND (i.country_code=l.country_code OR i.country_code IS NULL)) THEN RETURN NULL; END IF;
  SELECT a.token_expires_at INTO grant_expiry FROM public.jumia_authorizations a WHERE a.id=l.authorization_id
    AND a.merchant_id=l.merchant_id AND a.xmin=l.grant_xmin AND a.rotation_version=l.revision
    AND isfinite(a.token_expires_at) AND a.token_expires_at>clock_timestamp() FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) IS NOT TRUE THEN RETURN NULL; END IF;
  IF c.integration_id IS NOT NULL THEN
    SELECT * INTO observed FROM jumia_order_private.read_native_order_observation(use_row.observation_id,c.scope);
    IF NOT FOUND OR observed.integration_stamp<>use_row.integration_stamp OR observed.grant_stamp<>use_row.grant_stamp
      OR l.expires_at>observed.expires_at THEN RETURN NULL; END IF;
  END IF;
  RETURN least(grant_expiry,l.expires_at);
END $$;
CREATE FUNCTION jumia_order_private.enroll_native_order_checkpoint(p_scope jsonb,p_observation uuid,p_floor timestamptz)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE m uuid; i uuid; observed record;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR NOT isfinite(p_floor)
    OR p_floor<'epoch'::timestamptz OR p_floor<>date_trunc('second',p_floor) OR p_floor>=clock_timestamp()
    OR p_scope->>'connectionType' IS DISTINCT FROM 'self_authorization' OR p_scope->>'countryCode' IS DISTINCT FROM 'NG'
    THEN RETURN false; END IF;
  m:=(p_scope->>'merchantId')::uuid;
  i:=(p_scope->>'integrationId')::uuid;
  IF jumia_order_private.lock_order_source_rows(m) IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO observed FROM jumia_order_private.read_native_order_observation(p_observation,p_scope);
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_order_private.native_checkpoint WHERE integration_id=i)
    OR EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=i AND finished_at IS NULL AND superseded_by IS NULL)
    OR EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i AND state='open')
    THEN RETURN false; END IF;
  INSERT INTO jumia_order_private.native_observation_use(observation_id,integration_stamp,grant_stamp)
    VALUES(p_observation,observed.integration_stamp,observed.grant_stamp);
  INSERT INTO jumia_order_private.native_checkpoint(integration_id,scope,enrollment_observation_id,first_floor)
    VALUES(i,p_scope,p_observation,p_floor);
  IF clock_timestamp()>=observed.expires_at THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN false;
END $$;
CREATE FUNCTION jumia_order_private.open_native_order_window(p_integration uuid,p_observation uuid,p_upper timestamptz)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE c jumia_order_private.native_checkpoint; l jumia_order_private.lease; observed record; at_time timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR NOT isfinite(p_upper)
    OR p_upper<>date_trunc('second',p_upper) THEN RETURN NULL; END IF;
  SELECT * INTO c FROM jumia_order_private.native_checkpoint WHERE integration_id=p_integration;
  IF NOT FOUND OR jumia_order_private.lock_order_source_rows((c.scope->>'merchantId')::uuid) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO c FROM jumia_order_private.native_checkpoint WHERE integration_id=p_integration FOR SHARE NOWAIT;
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=p_integration
    AND finished_at IS NULL AND superseded_by IS NULL) THEN RETURN NULL; END IF;
  SELECT * INTO observed FROM jumia_order_private.read_native_order_observation(p_observation,c.scope);
  IF NOT FOUND THEN RETURN NULL; END IF;
  at_time:=clock_timestamp();
  IF p_upper>at_time OR p_upper<=coalesce(c.completed_cursor,c.first_floor)
    OR p_upper>coalesce(c.completed_cursor,c.first_floor)+interval '1 day' OR observed.expires_at<=at_time THEN RETURN NULL; END IF;
  -- prior_cursor is the driver's exact anchor, not the legacy row value. The
  -- truly nullable completed cursor remains independent in native_checkpoint.
  SELECT gen_random_uuid(),i.merchant_id,i.id,a.id,c.scope->>'environment',i.shop_id,i.marketplace_key,i.country_code,
    a.rotation_version,i.xmin,a.xmin,coalesce(c.completed_cursor,c.first_floor),i.sync_config,
    p_upper,at_time,observed.expires_at,false,'open',NULL::uuid
    INTO l FROM public.marketplace_integrations i JOIN public.jumia_authorizations a
      ON a.id=i.jumia_authorization_id AND a.merchant_id=i.merchant_id
    WHERE i.id=p_integration;
  IF NOT FOUND THEN RETURN NULL; END IF;
  l.work_window_id:=l.id;
  INSERT INTO jumia_order_private.native_observation_use VALUES
    (p_observation,l.id,observed.integration_stamp,observed.grant_stamp,c.completed_lease_id);
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(l.id,l.integration_id,l.id,greatest(c.first_floor,l.prior_cursor-interval '10 minutes'));
  INSERT INTO jumia_order_private.lease SELECT (l).*;
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN l.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;
CREATE FUNCTION jumia_order_private.renew_native_order_window(p_window uuid,p_old_lease uuid,p_observation uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE l jumia_order_private.lease; c jumia_order_private.native_checkpoint; prior_use jumia_order_private.native_observation_use;
  observed record; at_time timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  PERFORM FROM jumia_order_private.work_window WHERE id=p_window AND active_lease_id=p_old_lease
    AND finished_at IS NULL AND superseded_by IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_old_lease AND work_window_id=p_window FOR UPDATE NOWAIT;
  IF NOT FOUND OR l.state='finished' OR (l.state='open' AND clock_timestamp()<l.expires_at)
    OR jumia_order_private.lock_order_source_rows(l.merchant_id) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO c FROM jumia_order_private.native_checkpoint WHERE integration_id=l.integration_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO prior_use FROM jumia_order_private.native_observation_use WHERE lease_id=p_old_lease FOR SHARE NOWAIT;
  IF NOT FOUND OR prior_use.prior_completed_lease_id IS DISTINCT FROM c.completed_lease_id THEN RETURN NULL; END IF;
  SELECT * INTO observed FROM jumia_order_private.read_native_order_observation(p_observation,c.scope);
  IF NOT FOUND OR observed.integration_stamp<>prior_use.integration_stamp OR observed.grant_stamp<>prior_use.grant_stamp
    THEN RETURN NULL; END IF;
  at_time:=clock_timestamp();
  IF at_time>=observed.expires_at THEN RETURN NULL; END IF;
  l.id:=gen_random_uuid(); l.opened_at:=at_time; l.expires_at:=observed.expires_at; l.state:='open';
  INSERT INTO jumia_order_private.native_observation_use VALUES
    (p_observation,l.id,observed.integration_stamp,observed.grant_stamp,c.completed_lease_id);
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=p_old_lease;
  INSERT INTO jumia_order_private.lease SELECT (l).*;
  UPDATE jumia_order_private.work_window SET active_lease_id=l.id,verified_lease_id=NULL,overflow_reason=NULL WHERE id=p_window;
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN l.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

-- An exact native contraction will need a separately observed, pre-effects
-- successor in the orchestrator. Hold explicitly; leave old windows unchanged.
CREATE OR REPLACE FUNCTION jumia_order_private.contract_work_window(p_lease uuid,p_upper timestamptz,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE old_lease jumia_order_private.lease; successor jumia_order_private.lease; w jumia_order_private.work_window;
  at_time timestamptz:=clock_timestamp();
BEGIN
  IF NOT isfinite(p_upper) OR p_upper<>date_trunc('second',p_upper) OR NOT isfinite(p_expires)
    OR p_expires<=at_time OR p_expires>at_time+interval '5 minutes' THEN RETURN NULL; END IF;
  old_lease:=jumia_order_private.lock_work_lease(p_lease);
  IF old_lease.id IS NULL OR p_upper<=old_lease.prior_cursor OR p_upper>=old_lease.upper_cursor
    OR EXISTS(SELECT FROM jumia_order_private.native_checkpoint WHERE integration_id=old_lease.integration_id)
    THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE id=old_lease.work_window_id;
  IF w.overflow_reason IS NULL OR EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=w.id)
    OR EXISTS(SELECT FROM jumia_order_private.lease history JOIN jumia_order_private.member m ON m.lease_id=history.id
      WHERE history.work_window_id=w.id) THEN RETURN NULL; END IF;
  successor:=old_lease;
  successor.id:=gen_random_uuid(); successor.work_window_id:=successor.id;
  successor.upper_cursor:=p_upper; successor.opened_at:=at_time; successor.expires_at:=p_expires;
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=old_lease.id;
  UPDATE jumia_order_private.work_window SET superseded_by=successor.id,verified_lease_id=NULL WHERE id=w.id;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(successor.id,successor.integration_id,successor.id,w.lower_cursor);
  INSERT INTO jumia_order_private.lease SELECT (successor).*;
  IF jumia_order_private.work_scope_live(old_lease) IS NOT TRUE OR jumia_order_private.work_scope_live(successor) IS NOT TRUE
    THEN RAISE lock_not_available; END IF;
  RETURN successor.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION jumia_order_private.finish_work_window(p_lease uuid,p_upper timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE l jumia_order_private.lease; w jumia_order_private.work_window; c jumia_order_private.native_checkpoint;
  use_row jumia_order_private.native_observation_use; row_member record; deadline timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN false; END IF;
  -- Read-only acknowledgement of the exact retained terminal receipt, even
  -- when the observation has expired. No previous/sibling pointer qualifies.
  SELECT * INTO w FROM jumia_order_private.work_window WHERE active_lease_id=p_lease AND finished_at IS NOT NULL
    AND superseded_by IS NULL AND manifest_attested AND verified_lease_id=p_lease FOR SHARE NOWAIT;
  IF FOUND THEN
    SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease AND state='finished' AND work_window_id=w.id
      AND integration_id=w.integration_id AND upper_cursor=p_upper FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM FROM jumia_order_private.native_checkpoint WHERE integration_id=l.integration_id
      AND completed_cursor=p_upper AND completed_lease_id=l.id FOR SHARE NOWAIT;
    RETURN FOUND;
  END IF;
  l:=jumia_order_private.lock_work_lease(p_lease);
  IF l.id IS NULL OR l.upper_cursor IS DISTINCT FROM p_upper OR NOT EXISTS(SELECT FROM jumia_order_private.work_window active
    WHERE active.id=l.work_window_id AND active.manifest_attested AND active.verified_lease_id=l.id) THEN RETURN false; END IF;
  IF (SELECT count(*) FROM jumia_order_private.work_member WHERE window_id=l.work_window_id)>1000
    OR (SELECT coalesce(sum(item_count),0) FROM jumia_order_private.work_import WHERE window_id=l.work_window_id)>10000 THEN RETURN false; END IF;
  FOR row_member IN SELECT order_id FROM jumia_order_private.work_member WHERE window_id=l.work_window_id ORDER BY order_id LOOP
    IF jumia_order_private.work_member_status(l,row_member.order_id) IS DISTINCT FROM 'completed' THEN RETURN false; END IF;
  END LOOP;
  deadline:=jumia_order_private.lock_scope(l);
  IF deadline IS NULL OR clock_timestamp()>=deadline THEN RETURN false; END IF;
  SELECT * INTO c FROM jumia_order_private.native_checkpoint WHERE integration_id=l.integration_id;
  IF FOUND THEN
    SELECT * INTO use_row FROM jumia_order_private.native_observation_use WHERE lease_id=l.id;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE jumia_order_private.native_checkpoint SET completed_cursor=l.upper_cursor,completed_lease_id=l.id
      WHERE integration_id=l.integration_id AND completed_cursor IS NOT DISTINCT FROM nullif(l.prior_cursor,c.first_floor)
        AND completed_lease_id IS NOT DISTINCT FROM use_row.prior_completed_lease_id;
  ELSE
    UPDATE public.marketplace_integrations SET last_sync_at=l.upper_cursor,sync_error=NULL,sync_config=l.prior_config-'jumia_full_failure'
      WHERE id=l.integration_id AND merchant_id=l.merchant_id AND xmin=l.integration_xmin AND last_sync_at=l.prior_cursor
        AND sync_config=l.prior_config;
  END IF;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  UPDATE jumia_order_private.lease SET state='finished' WHERE id=l.id;
  UPDATE jumia_order_private.work_window SET finished_at=clock_timestamp() WHERE id=l.work_window_id;
  IF clock_timestamp()<l.opened_at OR clock_timestamp()>=deadline
    OR private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN false;
END $$;

REVOKE ALL ON TABLE jumia_order_private.native_checkpoint,jumia_order_private.native_observation_use
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.guard_native_coverage(),jumia_order_private.lock_order_source_rows(uuid),
  jumia_order_private.read_native_order_observation(uuid,jsonb),
  jumia_order_private.enroll_native_order_checkpoint(jsonb,uuid,timestamptz),
  jumia_order_private.open_native_order_window(uuid,uuid,timestamptz),
  jumia_order_private.renew_native_order_window(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
