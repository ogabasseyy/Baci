-- Owner-only exact already-delivered OAuth overlap. The original canonical,
-- items/cache and notification rows are read and locked, never rewritten.
BEGIN;

CREATE TABLE jumia_order_private.native_oauth_order_carry (
  window_id uuid NOT NULL, order_id text COLLATE "C" NOT NULL, lease_id uuid NOT NULL REFERENCES jumia_order_private.lease(id),
  origin_window_id uuid NOT NULL CHECK (origin_window_id<>window_id),
  origin_lease_id uuid NOT NULL REFERENCES jumia_order_private.lease(id) CHECK (origin_lease_id<>lease_id),
  canonical_id uuid NOT NULL, cache_id uuid NOT NULL,
  attempt_id uuid NOT NULL REFERENCES jumia_order_private.native_oauth_notification_delivery(attempt_id),
  country_code text COLLATE "C" NOT NULL CHECK (country_code IN ('CI','DZ','EG','GH','KE','MA','NG','SN','TN','UG','ZA')),
  member_stamp text NOT NULL, input_sha256 bytea NOT NULL CHECK (octet_length(input_sha256)=32),
  carried_at timestamptz NOT NULL CHECK (isfinite(carried_at)),
  PRIMARY KEY(window_id,order_id),
  FOREIGN KEY(window_id,order_id) REFERENCES jumia_order_private.work_member(window_id,order_id),
  FOREIGN KEY(origin_window_id,order_id) REFERENCES jumia_order_private.native_oauth_order_effect(window_id,order_id)
);
CREATE INDEX jumia_oauth_carry_lease_idx ON jumia_order_private.native_oauth_order_carry(lease_id);
CREATE INDEX jumia_oauth_carry_origin_lease_idx ON jumia_order_private.native_oauth_order_carry(origin_lease_id);
CREATE INDEX jumia_oauth_carry_effect_idx ON jumia_order_private.native_oauth_order_carry(origin_window_id,order_id);
CREATE INDEX jumia_oauth_carry_attempt_idx ON jumia_order_private.native_oauth_order_carry(attempt_id);
ALTER TABLE jumia_order_private.native_oauth_order_carry ENABLE ROW LEVEL SECURITY;
CREATE POLICY jumia_native_oauth_order_carry_owner_only ON jumia_order_private.native_oauth_order_carry
  AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE TRIGGER jumia_guard_native_oauth_order_carry BEFORE UPDATE OR DELETE ON jumia_order_private.native_oauth_order_carry
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_oauth_order_carry BEFORE TRUNCATE ON jumia_order_private.native_oauth_order_carry
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

CREATE FUNCTION jumia_order_private.find_native_oauth_order_carry_origin(p_lease uuid,p_order text)
RETURNS TABLE(current_lease jumia_order_private.lease,current_member jumia_order_private.work_member,current_stamp text,
  origin jumia_order_private.native_oauth_order_effect,attempt_id uuid)
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  live jumia_order_private.lease; prior jumia_order_private.lease; w jumia_order_private.work_window;
  c jumia_order_private.native_checkpoint; taken jumia_order_private.native_observation_use;
  a jumia_order_private.native_oauth_notification_attempt; old_member jumia_order_private.work_member;
  carrier jumia_order_private.native_oauth_order_carry; delivered timestamptz; expected_origin jsonb; candidate_origin jsonb;
  wanted uuid; member_second timestamptz; lower_at timestamptz; child_prior timestamptz; child_opened timestamptz;
  child_revision bigint; generation int;
BEGIN
  IF octet_length(p_order) NOT BETWEEN 1 AND 256 THEN RETURN; END IF;
  live:=jumia_order_private.lock_native_oauth_order_lease(p_lease);
  IF live.id IS NULL THEN RETURN; END IF;
  SELECT x.lower_cursor INTO lower_at FROM jumia_order_private.work_window x WHERE x.id=live.work_window_id
    AND x.manifest_attested AND x.verified_lease_id=live.id AND x.overflow_reason IS NULL;
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_order_private.work_import r WHERE r.window_id=live.work_window_id
      AND r.order_id=p_order COLLATE "C") THEN RETURN; END IF;
  SELECT m.* INTO current_member FROM jumia_order_private.work_member m WHERE m.window_id=live.work_window_id
    AND m.order_id=p_order COLLATE "C" AND live.order_countries ? m.country_code FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT pg_relation_filenode(m.tableoid)::text||':'||m.xmin::text||':'||m.ctid::text||':'||m.cmin::text
    INTO current_stamp FROM jumia_order_private.work_member m WHERE m.window_id=live.work_window_id AND m.order_id=current_member.order_id;
  member_second:=regexp_replace(current_member.updated_at_text,'\.[0-9]+','')::timestamptz;
  IF member_second NOT BETWEEN lower_at AND live.prior_cursor
    OR (member_second=live.prior_cursor AND current_member.updated_at_text ~ '\.[0-9]*[1-9]') THEN RETURN; END IF;
  SELECT x.* INTO c FROM jumia_order_private.native_checkpoint x
    JOIN jumia_order_private.native_observation_use u ON u.lease_id=live.id AND u.prior_completed_lease_id=x.completed_lease_id
    WHERE x.integration_id=live.integration_id AND x.completed_cursor=live.prior_cursor;
  IF NOT FOUND THEN RETURN; END IF;
  wanted:=c.completed_lease_id;
  child_prior:=live.prior_cursor; child_opened:=live.opened_at; child_revision:=live.revision;

  FOR generation IN 1..32 LOOP
    IF wanted IS NULL OR wanted=live.id THEN RETURN; END IF;
    SELECT x.* INTO w FROM jumia_order_private.work_window x WHERE x.active_lease_id=wanted AND x.integration_id=live.integration_id
      AND x.finished_at IS NOT NULL AND x.finished_at<=child_opened AND x.superseded_by IS NULL
      AND x.verified_lease_id=wanted AND x.manifest_attested AND x.overflow_reason IS NULL FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN; END IF;
    SELECT x.* INTO prior FROM jumia_order_private.lease x WHERE x.id=wanted AND x.work_window_id=w.id AND x.state='finished'
      AND x.integration_id=live.integration_id AND x.merchant_id=live.merchant_id AND x.environment=live.environment
      AND x.shop_id=live.shop_id AND x.marketplace_key='oauth' AND x.oauth_family_id=live.oauth_family_id
      AND x.authorization_id IS NULL AND x.country_code IS NULL AND x.order_countries=live.order_countries
      AND x.upper_cursor=child_prior AND x.revision<=child_revision
      AND x.opened_at<=w.finished_at AND w.finished_at<x.expires_at FOR SHARE NOWAIT;
    IF NOT FOUND OR w.lower_cursor IS DISTINCT FROM greatest(c.first_floor,prior.prior_cursor-interval '10 minutes')
      OR prior.upper_cursor<=prior.prior_cursor OR prior.upper_cursor>prior.prior_cursor+interval '1 day' THEN RETURN; END IF;
    SELECT u.* INTO taken FROM jumia_order_private.native_observation_use u WHERE u.lease_id=prior.id
      AND u.observation_id<>c.enrollment_observation_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN; END IF;
    -- Reconstruct the original completed checkpoint from immutable identity
    -- and the ancestor's own pair; the latest public/private ACK is not used.
    c.completed_cursor:=prior.upper_cursor; c.completed_lease_id:=prior.id;
    PERFORM FROM jumia_order_private.native_oauth_order_terminal t WHERE t.lease_id=prior.id AND t.window_id=w.id
      AND t.observation_id=taken.observation_id AND t.evidence_sha256=sha256(convert_to(jsonb_build_array(
        'jumia-native-oauth-order-terminal/v1',to_jsonb(prior),to_jsonb(w),to_jsonb(c),to_jsonb(taken),
        jumia_order_private.lock_native_oauth_finish_members(w.id))::text,'UTF8')) FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN; END IF;

    SELECT m.* INTO old_member FROM jumia_order_private.work_member m WHERE m.window_id=w.id
      AND m.order_id=current_member.order_id FOR SHARE NOWAIT;
    IF FOUND THEN
      IF ROW(old_member.country_code,old_member.updated_at_text,old_member.listing_fingerprint,old_member.total_items)
        IS DISTINCT FROM ROW(current_member.country_code,current_member.updated_at_text,
          current_member.listing_fingerprint,current_member.total_items) THEN RETURN; END IF;
      SELECT e.* INTO origin FROM jumia_order_private.native_oauth_order_effect e WHERE e.window_id=w.id
        AND e.order_id=old_member.order_id FOR SHARE NOWAIT;
      IF FOUND THEN
        IF ROW(origin.lease_id,origin.country_code,origin.integration_id,origin.merchant_id,origin.shop_id,origin.environment,origin.family_id)
          IS DISTINCT FROM ROW(prior.id,old_member.country_code,live.integration_id,live.merchant_id,live.shop_id::uuid,
            live.environment,live.oauth_family_id)
          OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.window_id=w.id AND k.order_id=old_member.order_id)
          THEN RETURN; END IF;
        EXIT;
      END IF;
      SELECT k.* INTO carrier FROM jumia_order_private.native_oauth_order_carry k WHERE k.window_id=w.id
        AND k.order_id=old_member.order_id AND k.lease_id=prior.id AND k.country_code=old_member.country_code
        AND k.carried_at>=prior.opened_at AND k.carried_at<=w.finished_at FOR SHARE NOWAIT;
      IF NOT FOUND OR NOT EXISTS(SELECT FROM jumia_order_private.work_member m WHERE m.window_id=w.id AND m.order_id=old_member.order_id
        AND pg_relation_filenode(m.tableoid)::text||':'||m.xmin::text||':'||m.ctid::text||':'||m.cmin::text=carrier.member_stamp)
        THEN RETURN; END IF;
      candidate_origin:=jsonb_build_array(carrier.origin_window_id,carrier.origin_lease_id,carrier.canonical_id,
        carrier.cache_id,carrier.attempt_id,carrier.input_sha256);
      IF expected_origin IS NOT NULL AND candidate_origin IS DISTINCT FROM expected_origin THEN RETURN; END IF;
      expected_origin:=candidate_origin;
    END IF;
    wanted:=taken.prior_completed_lease_id;
    child_prior:=prior.prior_cursor; child_opened:=prior.opened_at; child_revision:=prior.revision;
  END LOOP;
  IF origin.window_id IS NULL THEN RETURN; END IF;
  SELECT n.* INTO a FROM jumia_order_private.native_oauth_notification_attempt n WHERE n.environment=origin.environment
    AND n.merchant_id=origin.merchant_id AND n.shop_id=origin.shop_id AND n.order_id=origin.order_id FOR SHARE NOWAIT;
  IF NOT FOUND OR ROW(a.integration_id,a.family_id,a.window_id,a.lease_id,a.country_code,a.canonical_id,a.cache_id,a.attempt_expires_at)
    IS DISTINCT FROM ROW(origin.integration_id,origin.family_id,origin.window_id,origin.lease_id,origin.country_code,
      origin.canonical_id,origin.cache_id,prior.expires_at) OR a.attempted_at<prior.opened_at
    OR EXISTS(SELECT FROM jumia_order_private.notification_receipt n WHERE n.environment=origin.environment
      AND n.merchant_id=origin.merchant_id AND n.order_id=origin.order_id
      AND jumia_order_private.legacy_notification_shop_uuid(n.shop_id)=origin.shop_id) THEN RETURN; END IF;
  SELECT d.delivered_at INTO delivered FROM jumia_order_private.native_oauth_notification_delivery d
    WHERE d.attempt_id=a.attempt_id FOR SHARE NOWAIT;
  IF NOT FOUND OR delivered<a.attempted_at OR delivered>=a.attempt_expires_at OR delivered>w.finished_at THEN RETURN; END IF;
  IF expected_origin IS NOT NULL AND expected_origin IS DISTINCT FROM jsonb_build_array(origin.window_id,origin.lease_id,
      origin.canonical_id,origin.cache_id,a.attempt_id,origin.input_sha256) THEN RETURN; END IF;
  IF jumia_order_private.lock_native_oauth_order_lease(p_lease) IS DISTINCT FROM live THEN RETURN; END IF;
  current_lease:=live;
  attempt_id:=a.attempt_id;
  RETURN NEXT;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN;
END $$;

-- Historical sibling of the current-effect verifier: all the same exact
-- retained physical witnesses, but no attempt to reactivate an old lease.
CREATE FUNCTION jumia_order_private.lock_native_oauth_carry_origin_effect(e jumia_order_private.native_oauth_order_effect)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE m jumia_order_private.work_member; r jumia_order_private.work_import; items jsonb; stamps jsonb; versions jsonb;
BEGIN
  IF txid_current()-e.recorded_xid NOT BETWEEN 0 AND 2147483647 THEN RETURN false; END IF;
  SELECT x.* INTO m FROM jumia_order_private.work_member x WHERE x.window_id=e.window_id AND x.order_id=e.order_id
    AND x.country_code=e.country_code
    AND pg_relation_filenode(x.tableoid)::text||':'||x.xmin::text||':'||x.ctid::text||':'||x.cmin::text=e.member_stamp FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT x.* INTO r FROM jumia_order_private.work_import x WHERE x.window_id=e.window_id AND x.order_id=e.order_id
    AND x.canonical_id=e.canonical_id AND x.item_count=m.total_items AND x.recorded_xid=e.recorded_xid
    AND x.input_digest=e.canonical_input_sha256
    AND pg_relation_filenode(x.tableoid)::text||':'||x.xmin::text||':'||x.ctid::text||':'||x.cmin::text=e.work_stamp FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM FROM public.orders o WHERE o.id=e.canonical_id AND o.merchant_id=e.merchant_id
    AND o.external_source='jumia' AND o.external_id COLLATE "C"=e.order_id AND o.xmin=r.canonical_xmin
    AND o.import_metadata @> jsonb_build_object('platform','jumia','shopId',e.shop_id,'marketplaceKey','oauth',
      'jumiaOrderId',e.order_id,'jumiaUpdatedAt',m.updated_at_text,'workIntegrationId',e.integration_id,
      'workOAuthFamilyId',e.family_id,'workCountryCode',e.country_code,'workEnvironment',e.environment)
    AND pg_relation_filenode(o.tableoid)::text||':'||o.xmin::text||':'||o.ctid::text||':'||o.cmin::text=e.canonical_stamp
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  items:=jumia_order_private.native_oauth_effect_items(e.canonical_id,false);
  IF jsonb_array_length(items)<>m.total_items THEN RETURN false; END IF;
  SELECT jsonb_agg(jsonb_build_array(i.v->0,i.v->1) ORDER BY i.n),jsonb_agg(i.v->2 ORDER BY i.n)
    INTO versions,stamps FROM jsonb_array_elements(items) WITH ORDINALITY i(v,n);
  IF stamps IS DISTINCT FROM e.item_stamps OR r.item_versions IS DISTINCT FROM versions THEN RETURN false; END IF;
  PERFORM FROM public.jumia_orders j WHERE j.id=e.cache_id AND j.baci_order_id=e.canonical_id AND j.merchant_id=e.merchant_id
    AND j.jumia_order_id COLLATE "C"=e.order_id AND j.jumia_shop_id COLLATE "C"=e.shop_id::text
    AND j.marketplace_key COLLATE "C"='oauth' AND NOT j.notification_sent
    AND pg_relation_filenode(j.tableoid)::text||':'||j.xmin::text||':'||j.ctid::text||':'||j.cmin::text=e.cache_stamp
    AND jumia_order_private.work_cache_stored_digest(j)=e.cache_sha256 FOR SHARE NOWAIT;
  RETURN FOUND;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

CREATE FUNCTION jumia_order_private.native_oauth_order_carry_candidate(p_lease uuid,p_order text)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM jumia_order_private.find_native_oauth_order_carry_origin(p_lease,p_order))
$$;

CREATE FUNCTION jumia_order_private.lock_native_oauth_order_carried_completion(p_lease uuid,p_order text)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE proof record; e jumia_order_private.native_oauth_order_effect; l jumia_order_private.lease; sampled timestamptz;
BEGIN
  SELECT * INTO proof FROM jumia_order_private.find_native_oauth_order_carry_origin(p_lease,p_order);
  IF NOT FOUND THEN RETURN false; END IF;
  l:=proof.current_lease; e:=proof.origin;
  PERFORM FROM jumia_order_private.native_oauth_order_carry k WHERE k.window_id=l.work_window_id AND k.order_id=e.order_id
    AND k.lease_id=l.id AND k.origin_window_id=e.window_id AND k.origin_lease_id=e.lease_id AND k.canonical_id=e.canonical_id
    AND k.cache_id=e.cache_id AND k.attempt_id=proof.attempt_id AND k.country_code=e.country_code
    AND k.member_stamp=proof.current_stamp AND k.input_sha256=e.input_sha256
    AND k.carried_at>=l.opened_at AND k.carried_at<l.expires_at AND k.carried_at<=clock_timestamp() FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_order_private.lock_native_oauth_carry_origin_effect(e) IS NOT TRUE
    OR jumia_order_private.lock_native_oauth_order_lease(p_lease) IS DISTINCT FROM l THEN RETURN false; END IF;
  sampled:=clock_timestamp();
  RETURN (sampled>=l.opened_at AND sampled<l.expires_at AND private.merchant_has_marketplace_sync_v1(l.merchant_id,sampled)) IS TRUE;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

CREATE FUNCTION jumia_order_private.record_native_oauth_order_carried_completion(p_lease uuid,p_order text,p_listing text,
  p_projection jsonb,p_items jsonb,p_cache_frame jsonb,p_effect_scope jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE proof record; e jumia_order_private.native_oauth_order_effect; l jumia_order_private.lease; sampled timestamptz; digest bytea;
BEGIN
  IF current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on' OR octet_length(p_listing)<>74
    OR jsonb_typeof(p_projection)<>'object' OR octet_length(p_projection::text)>32768
    OR jsonb_typeof(p_items)<>'array' OR octet_length(p_items::text)>524288
    OR jsonb_typeof(p_cache_frame)<>'object' OR octet_length(p_cache_frame::text)>524288
    OR jsonb_typeof(p_effect_scope)<>'object' OR octet_length(p_effect_scope::text)>65536 THEN RETURN false; END IF;
  SELECT * INTO proof FROM jumia_order_private.find_native_oauth_order_carry_origin(p_lease,p_order);
  IF NOT FOUND THEN RETURN false; END IF;
  l:=proof.current_lease; e:=proof.origin;
  digest:=sha256(convert_to(jsonb_build_array(p_listing,p_projection,p_items,p_cache_frame,p_effect_scope)::text,'UTF8'));
  IF p_listing COLLATE "C" IS DISTINCT FROM (proof.current_member).listing_fingerprint
    OR jsonb_array_length(p_items) IS DISTINCT FROM (proof.current_member).total_items
    OR digest IS DISTINCT FROM e.input_sha256 OR jumia_order_private.lock_native_oauth_carry_origin_effect(e) IS NOT TRUE THEN RETURN false; END IF;
  sampled:=clock_timestamp();
  IF sampled<l.opened_at OR sampled>=l.expires_at THEN RETURN false; END IF;
  INSERT INTO jumia_order_private.native_oauth_order_carry(window_id,order_id,lease_id,origin_window_id,origin_lease_id,
    canonical_id,cache_id,attempt_id,country_code,member_stamp,input_sha256,carried_at)
    VALUES(l.work_window_id,e.order_id,l.id,e.window_id,e.lease_id,e.canonical_id,e.cache_id,proof.attempt_id,
      e.country_code,proof.current_stamp,e.input_sha256,sampled)
    ON CONFLICT (window_id,order_id) DO NOTHING;
  IF jumia_order_private.lock_native_oauth_order_carried_completion(l.id,e.order_id) IS NOT TRUE
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on' THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

REVOKE ALL ON TABLE jumia_order_private.native_oauth_order_carry
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON FUNCTION jumia_order_private.find_native_oauth_order_carry_origin(uuid,text),
  jumia_order_private.lock_native_oauth_carry_origin_effect(jumia_order_private.native_oauth_order_effect),
  jumia_order_private.native_oauth_order_carry_candidate(uuid,text),
  jumia_order_private.lock_native_oauth_order_carried_completion(uuid,text),
  jumia_order_private.record_native_oauth_order_carried_completion(uuid,text,text,jsonb,jsonb,jsonb,jsonb)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
