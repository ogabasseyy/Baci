-- Owner-only native OAuth coverage advancement and observational terminal ACK.
-- This does not claim or confirm delivery, renew work, or rewrite any old path.
BEGIN;

CREATE TABLE jumia_order_private.native_oauth_order_terminal (
  lease_id uuid PRIMARY KEY REFERENCES jumia_order_private.lease(id),
  window_id uuid NOT NULL UNIQUE REFERENCES jumia_order_private.work_window(id),
  observation_id uuid NOT NULL UNIQUE REFERENCES jumia_order_private.native_observation_use(observation_id),
  evidence_sha256 bytea NOT NULL CHECK (octet_length(evidence_sha256)=32)
);
ALTER TABLE jumia_order_private.native_oauth_order_terminal ENABLE ROW LEVEL SECURITY;
CREATE POLICY jumia_native_oauth_order_terminal_owner_only ON jumia_order_private.native_oauth_order_terminal
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE TRIGGER jumia_guard_native_oauth_order_terminal BEFORE UPDATE OR DELETE ON jumia_order_private.native_oauth_order_terminal
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_oauth_order_terminal BEFORE TRUNCATE ON jumia_order_private.native_oauth_order_terminal
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

-- Caller holds the active window first. The extra row detects oversize without
-- an unbounded scan; order is stable across the old member query and ACK.
CREATE FUNCTION jumia_order_private.lock_native_oauth_finish_members(p_window uuid)
RETURNS jsonb LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.order_id COLLATE "C"),'[]'::jsonb)
  FROM (SELECT a.order_id,a.country_code,a.updated_at_text,a.listing_fingerprint,a.total_items
    FROM jumia_order_private.work_member a WHERE a.window_id=p_window
    ORDER BY a.order_id COLLATE "C" LIMIT 1001 FOR SHARE OF a NOWAIT) m
$$;

CREATE FUNCTION jumia_order_private.finish_native_oauth_order_window(p_lease uuid,p_upper timestamptz)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  w jumia_order_private.work_window; l jumia_order_private.lease; c jumia_order_private.native_checkpoint;
  used jumia_order_private.native_observation_use;
  acknowledging boolean; sealed_scope jsonb; members jsonb; m jsonb; canonical uuid;
  proof record; terminal_hash bytea; finished timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR NOT isfinite(p_upper) OR p_upper<>date_trunc('second',p_upper) THEN RETURN false; END IF;
  -- An ACK is a read of the existing terminal state, not a new validation
  -- against the active grant, entitlement, or a potentially expired seal.
  SELECT * INTO w FROM jumia_order_private.work_window x WHERE x.active_lease_id=p_lease AND x.finished_at IS NOT NULL
    AND x.superseded_by IS NULL AND x.manifest_attested AND x.verified_lease_id=p_lease AND x.overflow_reason IS NULL
    FOR SHARE NOWAIT;
  acknowledging:=FOUND;
  IF acknowledging THEN
    SELECT * INTO l FROM jumia_order_private.lease x WHERE x.id=p_lease AND x.work_window_id=w.id
      AND x.integration_id=w.integration_id AND x.state='finished' AND x.oauth_family_id IS NOT NULL
      AND x.authorization_id IS NULL AND x.country_code IS NULL AND x.marketplace_key='oauth' AND NOT x.page_complete
      FOR SHARE NOWAIT;
    IF NOT FOUND OR w.finished_at<l.opened_at OR w.finished_at>=l.expires_at OR w.finished_at>clock_timestamp()
      THEN RETURN false; END IF;
  ELSE
    IF current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on' THEN RETURN false; END IF;
    l:=jumia_order_private.lock_native_oauth_order_lease(p_lease);
    IF l.id IS NULL THEN RETURN false; END IF;
    SELECT * INTO w FROM jumia_order_private.work_window x WHERE x.id=l.work_window_id
      AND x.active_lease_id=l.id AND x.manifest_attested AND x.verified_lease_id=l.id AND x.overflow_reason IS NULL;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  IF l.upper_cursor IS DISTINCT FROM p_upper OR l.prior_cursor IS NULL
    OR l.upper_cursor<=l.prior_cursor OR l.upper_cursor>l.prior_cursor+interval '1 day' THEN RETURN false; END IF;

  sealed_scope:=jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'shopId',l.shop_id,
    'environment',l.environment,'connectionType','oauth','familyId',l.oauth_family_id,'grantRevision',l.revision::text);
  SELECT x.* INTO c FROM jumia_order_private.native_checkpoint x
    JOIN jumia_order_private.native_observation_use e ON e.observation_id=x.enrollment_observation_id
      AND e.lease_id IS NULL AND e.prior_completed_lease_id IS NULL
    WHERE x.integration_id=l.integration_id AND (x.scope-'grantRevision')=(sealed_scope-'grantRevision')
      AND (x.scope->>'grantRevision')::bigint<=l.revision FOR SHARE OF x,e NOWAIT;
  IF NOT FOUND OR w.lower_cursor IS DISTINCT FROM greatest(c.first_floor,l.prior_cursor-interval '10 minutes') THEN RETURN false; END IF;
  SELECT * INTO used FROM jumia_order_private.native_observation_use u WHERE u.lease_id=l.id
    AND u.observation_id<>c.enrollment_observation_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM jumia_order_private.native_oauth_order_authority h WHERE h.integration_id=l.integration_id
    AND h.observation_id<>used.observation_id AND (h.scope-'grantRevision')=(sealed_scope-'grantRevision')
    AND h.order_countries=l.order_countries AND h.integration_stamp=used.integration_stamp
    AND (h.scope->>'grantRevision')::bigint<=l.revision
    AND ((h.scope->>'grantRevision')::bigint<l.revision OR h.grant_stamp=used.grant_stamp) FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  members:=jumia_order_private.lock_native_oauth_finish_members(w.id);
  IF jsonb_array_length(members)>1000 OR EXISTS(SELECT FROM jsonb_array_elements(members) a(v)
    WHERE a.v->>'country_code' IS NULL OR NOT l.order_countries ? (a.v->>'country_code'))
    OR (SELECT coalesce(sum((v->>'total_items')::integer),0) FROM jsonb_array_elements(members) a(v))>10000
    THEN RETURN false; END IF;

  IF acknowledging THEN
    IF c.completed_cursor IS DISTINCT FROM p_upper OR c.completed_lease_id IS DISTINCT FROM l.id THEN RETURN false; END IF;
    terminal_hash:=sha256(convert_to(jsonb_build_array('jumia-native-oauth-order-terminal/v1',
      to_jsonb(l),to_jsonb(w),to_jsonb(c),to_jsonb(used),members)::text,'UTF8'));
    PERFORM FROM jumia_order_private.native_oauth_order_terminal t WHERE t.lease_id=l.id AND t.window_id=w.id
      AND t.observation_id=used.observation_id AND t.evidence_sha256=terminal_hash FOR SHARE NOWAIT;
    RETURN FOUND;
  END IF;

  IF c.completed_lease_id IS DISTINCT FROM used.prior_completed_lease_id
    OR coalesce(c.completed_cursor,c.first_floor) IS DISTINCT FROM l.prior_cursor
    OR jsonb_array_length(members)<>(SELECT count(*) FROM (
      SELECT FROM jumia_order_private.native_oauth_order_effect e WHERE e.window_id=w.id LIMIT 1001) bound)
    THEN RETURN false; END IF;
  -- The notification read pins/checks the exact Task 26 effect (member,
  -- canonical/items, cache) and exact Task 27 delivery. Nothing is claimed
  -- or written here. Branching on totals alone cannot prove the manifest.
  FOR m IN SELECT a.v FROM jsonb_array_elements(members) WITH ORDINALITY a(v,n) ORDER BY a.n LOOP
    SELECT e.canonical_id INTO canonical FROM jumia_order_private.native_oauth_order_effect e
      WHERE e.window_id=w.id AND e.order_id=(m->>'order_id') COLLATE "C" AND e.lease_id=l.id
        AND e.country_code=(m->>'country_code') COLLATE "C" FOR SHARE NOWAIT;
    IF NOT FOUND OR jumia_order_private.native_oauth_order_notification_delivered(l.id,m->>'order_id',canonical) IS NOT TRUE
      THEN RETURN false; END IF;
  END LOOP;
  IF jumia_order_private.lock_native_oauth_order_lease(l.id) IS DISTINCT FROM l THEN RETURN false; END IF;

  -- Only the independent native anchor is advanced. The captured old use and
  -- whole row compare supply the CAS, including its possibly NULL prior ID.
  UPDATE jumia_order_private.native_checkpoint x SET completed_cursor=l.upper_cursor,completed_lease_id=l.id
    WHERE x.integration_id=l.integration_id AND x IS NOT DISTINCT FROM c
      AND x.completed_lease_id IS NOT DISTINCT FROM used.prior_completed_lease_id
      AND coalesce(x.completed_cursor,x.first_floor)=l.prior_cursor;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  UPDATE jumia_order_private.lease x SET state='finished' WHERE x.id=l.id AND x IS NOT DISTINCT FROM l;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  finished:=clock_timestamp();
  IF finished<l.opened_at OR finished>=l.expires_at THEN RAISE lock_not_available; END IF;
  UPDATE jumia_order_private.work_window x SET finished_at=finished WHERE x.id=w.id AND x IS NOT DISTINCT FROM w;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  c.completed_lease_id:=l.id; c.completed_cursor:=l.upper_cursor;
  l.state:='finished'; w.finished_at:=finished;
  terminal_hash:=sha256(convert_to(jsonb_build_array('jumia-native-oauth-order-terminal/v1',
    to_jsonb(l),to_jsonb(w),to_jsonb(c),to_jsonb(used),members)::text,'UTF8'));
  INSERT INTO jumia_order_private.native_oauth_order_terminal(lease_id,window_id,observation_id,evidence_sha256)
    VALUES(l.id,w.id,used.observation_id,terminal_hash);

  -- The active validator must no longer authorize this lease. Recheck the
  -- original current proof without reopening it, against the still-held
  -- source locks. A deadline or physical drift unwinds every terminal change.
  SELECT * INTO proof FROM jumia_order_private.read_native_oauth_order_observation(used.observation_id,sealed_scope);
  IF NOT FOUND OR proof.integration_stamp IS DISTINCT FROM used.integration_stamp
    OR proof.grant_stamp IS DISTINCT FROM used.grant_stamp OR proof.expires_at IS DISTINCT FROM l.expires_at
    OR proof.order_countries IS DISTINCT FROM l.order_countries
    OR NOT EXISTS(SELECT FROM jumia_order_private.native_checkpoint x JOIN jumia_order_private.lease v ON v.id=l.id
      JOIN jumia_order_private.work_window t ON t.id=w.id
      JOIN jumia_order_private.native_oauth_order_terminal f ON f.lease_id=v.id AND f.window_id=t.id
      WHERE x.integration_id=l.integration_id AND x IS NOT DISTINCT FROM c AND v IS NOT DISTINCT FROM l
        AND t IS NOT DISTINCT FROM w AND f.observation_id=used.observation_id AND f.evidence_sha256=terminal_hash)
    OR jumia_order_private.lock_native_oauth_finish_members(w.id) IS DISTINCT FROM members THEN RAISE lock_not_available; END IF;
  finished:=clock_timestamp();
  IF current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR finished<w.finished_at OR finished>=l.expires_at
    OR private.merchant_has_marketplace_sync_v1(l.merchant_id,finished) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

REVOKE ALL ON TABLE jumia_order_private.native_oauth_order_terminal
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.lock_native_oauth_finish_members(uuid),
  jumia_order_private.finish_native_oauth_order_window(uuid,timestamptz)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.finish_native_oauth_order_window(uuid,timestamptz) IS
  'Owner-only exact independent OAuth completion; latest terminal ACK is observational and never authorizes work.';
COMMIT;
