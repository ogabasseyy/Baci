-- Dormant owner-only native order subdivision. No scheduler, signer, role
-- grant, cursor advancement, or change to the existing public/legacy calls.
BEGIN;

CREATE TABLE jumia_order_private.native_order_read_pressure (
  lease_id uuid PRIMARY KEY REFERENCES jumia_order_private.lease(id),
  window_id uuid NOT NULL REFERENCES jumia_order_private.work_window(id),
  member_count integer NOT NULL CHECK (member_count BETWEEN 2 AND 1000),
  proved_at timestamptz NOT NULL CHECK (isfinite(proved_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  CHECK (proved_at<expires_at AND expires_at-proved_at<=(member_count-1)*interval '325 milliseconds')
);
ALTER TABLE jumia_order_private.native_order_read_pressure ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER jumia_guard_native_order_read_pressure BEFORE UPDATE OR DELETE ON jumia_order_private.native_order_read_pressure
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_order_read_pressure BEFORE TRUNCATE ON jumia_order_private.native_order_read_pressure
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

-- The caller holds the exact window/active lease and merchant locks. Any
-- carried overlap already has a work_import FK. Check older generations'
-- member receipts too. Logical notification receipts are not lease-local:
-- only independently proven native delivered history is safe to set aside.
CREATE FUNCTION jumia_order_private.native_order_window_has_effects(l jumia_order_private.lease)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE receipt jumia_order_private.notification_receipt; overlap jumia_order_private.work_overlap;
BEGIN
  IF EXISTS(SELECT FROM jumia_order_private.work_import r WHERE r.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.lease h JOIN jumia_order_private.member m ON m.lease_id=h.id
      WHERE h.work_window_id=l.work_window_id) THEN RETURN true; END IF;
  FOR receipt IN SELECT n.* FROM jumia_order_private.work_member m
      JOIN jumia_order_private.notification_receipt n ON n.order_id=m.order_id AND n.environment=l.environment
        AND n.merchant_id=l.merchant_id AND n.shop_id=l.shop_id AND n.marketplace_key=l.marketplace_key
      WHERE m.window_id=l.work_window_id ORDER BY m.order_id
  LOOP
    IF receipt.delivered_at IS NULL OR receipt.delivered_at>clock_timestamp() THEN RETURN true; END IF;
    -- This locks the latest finished predecessor, exact canonical/item
    -- versions, bound cache, and the receipt. Do not fall back to older proof.
    overlap:=jumia_order_private.find_work_overlap(l,receipt.order_id);
    IF overlap.predecessor_window_id IS NULL OR overlap.delivery_attempt_id IS DISTINCT FROM receipt.attempt_id THEN RETURN true; END IF;
    -- A durable finish is not necessarily native. Require both the exact
    -- completed native overlap and a native origin for the attempt. Later
    -- completed windows may reuse it only through their stored carry proof.
    PERFORM FROM jumia_order_private.work_window finished
      JOIN jumia_order_private.native_observation_use finish_use ON finish_use.lease_id=finished.active_lease_id
      JOIN jumia_order_private.lease origin ON origin.id=receipt.attempt_lease_id
      JOIN jumia_order_private.native_observation_use attempt_use ON attempt_use.lease_id=origin.id
      JOIN jumia_order_private.work_window origin_window ON origin_window.id=origin.work_window_id
      JOIN jumia_order_private.lease origin_finished ON origin_finished.id=origin_window.active_lease_id
        AND origin_finished.work_window_id=origin_window.id AND origin_finished.integration_id=l.integration_id
        AND origin_finished.state='finished' AND origin_finished.upper_cursor=origin.upper_cursor
      JOIN jumia_order_private.native_observation_use origin_finish_use ON origin_finish_use.lease_id=origin_finished.id
      JOIN jumia_order_private.member m ON m.lease_id=origin.id AND m.order_id=receipt.order_id
        AND m.baci_order_id=receipt.baci_order_id AND m.written_digest IS NOT NULL
      WHERE finished.id=overlap.predecessor_window_id AND origin_window.id<>l.work_window_id
        AND origin_window.integration_id=l.integration_id AND origin_window.superseded_by IS NULL
        AND origin_window.finished_at>=receipt.delivered_at AND origin_window.verified_lease_id=origin_window.active_lease_id
        AND origin_window.manifest_attested AND origin.state IN ('failed','finished')
        AND origin.upper_cursor<=l.prior_cursor AND receipt.attempted_at>=origin.opened_at
        AND receipt.delivered_at<least(origin.expires_at,receipt.attempt_expires_at)
        AND ROW(origin.merchant_id,origin.integration_id,origin.authorization_id,origin.environment,origin.shop_id,
          origin.marketplace_key,origin.country_code,origin.revision,origin.grant_xmin)
        IS NOT DISTINCT FROM ROW(l.merchant_id,l.integration_id,l.authorization_id,l.environment,l.shop_id,
          l.marketplace_key,l.country_code,l.revision,l.grant_xmin)
        AND (finished.id=origin_window.id OR EXISTS(SELECT FROM jumia_order_private.work_overlap carry
          WHERE carry.window_id=finished.id AND carry.order_id=receipt.order_id AND carry.delivery_attempt_id=receipt.attempt_id))
      FOR SHARE OF origin,origin_window,origin_finished,m NOWAIT;
    IF NOT FOUND THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END
$$;

CREATE FUNCTION jumia_order_private.record_native_order_read_pressure(p_lease uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE l jumia_order_private.lease; members integer; sampled timestamptz;
BEGIN
  -- 189000 revalidates the exact native source and its sealed observation.
  l:=jumia_order_private.lock_work_lease(p_lease);
  IF l.id IS NULL OR NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use u WHERE u.lease_id=l.id)
    OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id
      AND w.manifest_attested AND w.verified_lease_id=l.id)
    OR jumia_order_private.native_order_window_has_effects(l) IS NOT FALSE THEN RETURN false; END IF;
  SELECT count(*) INTO members FROM (SELECT FROM jumia_order_private.work_member
    WHERE window_id=l.work_window_id LIMIT 1001) bounded;
  sampled:=clock_timestamp();
  -- Even if the first GET could start immediately, the last could not
  -- start before this lower bound. This is not a prediction of completion.
  IF members NOT BETWEEN 2 AND 1000 OR sampled<l.opened_at OR sampled>=l.expires_at
    OR l.expires_at-sampled>(members-1)*interval '325 milliseconds' THEN RETURN false; END IF;
  INSERT INTO jumia_order_private.native_order_read_pressure(lease_id,window_id,member_count,proved_at,expires_at)
    VALUES(l.id,l.work_window_id,members,sampled,l.expires_at) ON CONFLICT (lease_id) DO NOTHING;
  IF NOT EXISTS(SELECT FROM jumia_order_private.native_order_read_pressure p WHERE p.lease_id=l.id
    AND p.window_id=l.work_window_id AND p.member_count=members AND p.expires_at=l.expires_at)
    OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN false;
END $$;

CREATE FUNCTION jumia_order_private.contract_native_order_window(p_window uuid,p_old_lease uuid,p_observation uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE w jumia_order_private.work_window; previous jumia_order_private.lease; successor jumia_order_private.lease;
  c jumia_order_private.native_checkpoint; prior_use jumia_order_private.native_observation_use;
  observed record; at_time timestamptz; midpoint timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE id=p_window AND active_lease_id=p_old_lease
    AND finished_at IS NULL AND superseded_by IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO previous FROM jumia_order_private.lease WHERE id=p_old_lease AND work_window_id=w.id
    AND integration_id=w.integration_id AND state IN ('open','failed') FOR UPDATE NOWAIT;
  IF NOT FOUND OR previous.prior_cursor IS NULL OR previous.prior_cursor<>date_trunc('second',previous.prior_cursor)
    OR previous.upper_cursor>previous.prior_cursor+interval '1 day' THEN RETURN NULL; END IF;
  midpoint:=previous.prior_cursor+floor(extract(epoch FROM (previous.upper_cursor-previous.prior_cursor))/2)*interval '1 second';
  IF midpoint<=previous.prior_cursor OR midpoint>=previous.upper_cursor THEN RETURN NULL; END IF;
  IF w.overflow_reason IS NULL AND NOT (w.manifest_attested AND w.verified_lease_id IS NOT DISTINCT FROM previous.id
    AND EXISTS(SELECT FROM jumia_order_private.native_order_read_pressure p WHERE p.lease_id=previous.id
      AND p.window_id=w.id AND p.expires_at=previous.expires_at AND p.member_count=(
        SELECT count(*) FROM (SELECT FROM jumia_order_private.work_member WHERE window_id=w.id LIMIT 1001) bounded)))
    THEN RETURN NULL; END IF;

  IF jumia_order_private.lock_order_source_rows(previous.merchant_id) IS NOT TRUE
    OR jumia_order_private.native_order_window_has_effects(previous) IS NOT FALSE THEN RETURN NULL; END IF;
  SELECT * INTO c FROM jumia_order_private.native_checkpoint WHERE integration_id=previous.integration_id FOR SHARE NOWAIT;
  IF NOT FOUND OR previous.prior_cursor IS DISTINCT FROM coalesce(c.completed_cursor,c.first_floor)
    OR w.lower_cursor IS DISTINCT FROM greatest(c.first_floor,previous.prior_cursor-interval '10 minutes') THEN RETURN NULL; END IF;
  SELECT * INTO prior_use FROM jumia_order_private.native_observation_use WHERE lease_id=previous.id FOR SHARE NOWAIT;
  IF NOT FOUND OR prior_use.prior_completed_lease_id IS DISTINCT FROM c.completed_lease_id
    OR EXISTS(SELECT FROM jumia_order_private.native_observation_use u WHERE u.observation_id=p_observation) THEN RETURN NULL; END IF;
  -- Lock and validate the fresh proof against the original physical
  -- integration and grant, even when the old observation is already expired.
  SELECT * INTO observed FROM jumia_order_private.read_native_order_observation(p_observation,c.scope);
  IF NOT FOUND OR observed.integration_stamp IS DISTINCT FROM prior_use.integration_stamp
    OR observed.grant_stamp IS DISTINCT FROM prior_use.grant_stamp THEN RETURN NULL; END IF;
  at_time:=clock_timestamp();
  IF at_time>=observed.expires_at THEN RETURN NULL; END IF;

  successor:=previous;
  successor.id:=gen_random_uuid(); successor.work_window_id:=successor.id;
  successor.upper_cursor:=midpoint; successor.opened_at:=at_time; successor.expires_at:=observed.expires_at; successor.state:='open';
  INSERT INTO jumia_order_private.native_observation_use(observation_id,lease_id,integration_stamp,grant_stamp,prior_completed_lease_id)
    VALUES(p_observation,successor.id,observed.integration_stamp,observed.grant_stamp,c.completed_lease_id);
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=previous.id;
  UPDATE jumia_order_private.work_window SET superseded_by=successor.id,verified_lease_id=NULL WHERE id=w.id;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(successor.id,successor.integration_id,successor.id,w.lower_cursor);
  INSERT INTO jumia_order_private.lease SELECT (successor).*;
  IF jumia_order_private.work_scope_live(successor) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN successor.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON TABLE jumia_order_private.native_order_read_pressure
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.native_order_window_has_effects(jumia_order_private.lease),
  jumia_order_private.record_native_order_read_pressure(uuid),jumia_order_private.contract_native_order_window(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
