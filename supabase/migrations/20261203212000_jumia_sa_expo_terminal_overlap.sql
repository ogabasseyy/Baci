-- Dormant Self Authorization continuity. A complete Expo rejection is not delivery.
BEGIN;

CREATE TYPE jumia_order_private.sa_notification_outcome AS ENUM ('delivered','no-reachable-devices');
ALTER TABLE jumia_order_private.work_overlap ADD COLUMN notification_outcome
  jumia_order_private.sa_notification_outcome NOT NULL DEFAULT 'delivered';

-- Read the exact original one-shot proof. Historical cache tuples can have
-- moved in later windows; verify origin receipts here and the appropriate
-- physical cache/canonical tuple at each existing call site, not twice.
CREATE FUNCTION jumia_order_private.sa_expo_negative_origin(l jumia_order_private.lease,n jumia_order_private.notification_receipt)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE origin_window uuid;
BEGIN
  -- Completion and carry call this directly, so keep the original terminal
  -- command's durability fence here as well as at its read/write dispatcher.
  IF current_setting('synchronous_commit') IS DISTINCT FROM 'on' OR current_setting('fsync') IS DISTINCT FROM 'on'
    OR l.oauth_family_id IS NOT NULL OR l.authorization_id IS NULL OR n.delivered_at IS NOT NULL
    OR ROW(l.environment,l.merchant_id,l.shop_id,l.marketplace_key) IS DISTINCT FROM
      ROW(n.environment,n.merchant_id,n.shop_id,n.marketplace_key) THEN RETURN NULL; END IF;
  SELECT w.id INTO origin_window FROM jumia_order_private.lease o
    JOIN jumia_order_private.work_window w ON w.id=o.work_window_id AND w.integration_id=o.integration_id
    JOIN jumia_order_private.work_import r ON r.window_id=w.id AND r.order_id=n.order_id AND r.canonical_id=n.baci_order_id
    JOIN jumia_order_private.member m ON m.lease_id=o.id AND m.order_id=r.order_id AND m.baci_order_id=r.canonical_id
      AND m.canonical_xmin=r.canonical_xmin
    JOIN jumia_order_private.work_cache_frame b ON b.window_id=w.id AND b.order_id=m.order_id
      AND b.cache_id=m.cache_id AND b.frame_digest=m.written_digest
    JOIN jumia_order_private.expo_notification_frame f ON f.attempt_id=n.attempt_id AND f.lease_id=o.id
    JOIN jumia_order_private.expo_no_reachable_devices d ON d.attempt_id=f.attempt_id
    WHERE o.id=n.attempt_lease_id AND o.oauth_family_id IS NULL AND w.manifest_attested AND w.superseded_by IS NULL
      AND ROW(o.merchant_id,o.integration_id,o.authorization_id,o.environment,o.shop_id,o.marketplace_key,o.country_code,
        o.revision,o.grant_xmin,o.integration_xmin) IS NOT DISTINCT FROM ROW(l.merchant_id,l.integration_id,l.authorization_id,
        l.environment,l.shop_id,l.marketplace_key,l.country_code,l.revision,l.grant_xmin,l.integration_xmin)
      AND n.attempted_at>=o.opened_at AND n.attempt_expires_at<=o.expires_at AND f.bound_at>=n.attempted_at
      AND d.rejected_at>=f.bound_at AND d.rejected_at<n.attempt_expires_at AND d.rejected_at<=clock_timestamp()
      AND (
        (w.id=l.work_window_id AND w.active_lease_id=l.id AND w.finished_at IS NULL AND o.id=l.id AND o.state='open')
        OR (EXISTS (SELECT FROM jumia_order_private.native_observation_use ou
              JOIN jumia_order_private.native_observation_use cu ON cu.lease_id=l.id
                AND ROW(cu.integration_stamp,cu.grant_stamp)=ROW(ou.integration_stamp,ou.grant_stamp)
              WHERE ou.lease_id=o.id FOR SHARE OF ou,cu NOWAIT)
          AND ((w.id=l.work_window_id AND w.active_lease_id=l.id AND w.finished_at IS NULL AND o.state='failed'
                AND d.rejected_at<=l.opened_at
                AND ROW(o.prior_cursor,o.upper_cursor) IS NOT DISTINCT FROM ROW(l.prior_cursor,l.upper_cursor))
            OR (w.id<>l.work_window_id AND w.finished_at>=d.rejected_at AND w.finished_at<=clock_timestamp()
              AND w.verified_lease_id=w.active_lease_id AND o.state IN ('failed','finished') AND o.upper_cursor<=l.prior_cursor
              AND EXISTS(SELECT FROM jumia_order_private.lease fin
                JOIN jumia_order_private.native_observation_use fu ON fu.lease_id=fin.id
                JOIN jumia_order_private.native_observation_use ou ON ou.lease_id=o.id
                  AND ROW(ou.integration_stamp,ou.grant_stamp)=ROW(fu.integration_stamp,fu.grant_stamp)
                WHERE fin.id=w.active_lease_id AND fin.work_window_id=w.id AND fin.integration_id=l.integration_id
                  AND fin.state='finished' AND fin.upper_cursor=o.upper_cursor AND w.finished_at>=fin.opened_at
                  AND w.finished_at<fin.expires_at FOR SHARE OF fin,fu,ou NOWAIT)))))
    FOR SHARE OF o,w,r,m,b,f,d NOWAIT;
  RETURN origin_window;
END $$;

-- The exact evidence window either owns the original attempt or contains
-- its stored negative carry. A receipt from any other window is insufficient.
CREATE FUNCTION jumia_order_private.sa_expo_negative_matches(
  l jumia_order_private.lease,n jumia_order_private.notification_receipt,p_evidence_window uuid
) RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE origin uuid;
BEGIN
  origin:=jumia_order_private.sa_expo_negative_origin(l,n);
  IF origin IS NULL THEN RETURN false; END IF;
  IF origin=p_evidence_window THEN RETURN true; END IF;
  PERFORM FROM jumia_order_private.work_overlap c
    JOIN jumia_order_private.work_window w ON w.id=c.window_id AND w.integration_id=l.integration_id
    JOIN jumia_order_private.lease h ON h.id=w.active_lease_id AND h.work_window_id=w.id AND h.integration_id=l.integration_id
    JOIN jumia_order_private.native_observation_use hu ON hu.lease_id=h.id
    JOIN jumia_order_private.native_observation_use lu ON lu.lease_id=l.id
      AND ROW(lu.integration_stamp,lu.grant_stamp)=ROW(hu.integration_stamp,hu.grant_stamp)
    JOIN jumia_order_private.work_import r ON r.window_id=w.id AND r.order_id=c.order_id AND r.canonical_id=n.baci_order_id
    WHERE c.window_id=p_evidence_window AND c.order_id=n.order_id AND c.delivery_attempt_id=n.attempt_id
      AND c.notification_outcome='no-reachable-devices' AND h.state='finished' AND h.upper_cursor<=l.prior_cursor
      AND w.verified_lease_id=h.id AND w.manifest_attested AND w.superseded_by IS NULL
      AND w.finished_at>=h.opened_at AND w.finished_at<h.expires_at AND w.finished_at<=clock_timestamp()
    FOR SHARE OF c,w,h,hu,lu,r NOWAIT;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION jumia_order_private.find_work_overlap(l jumia_order_private.lease,p_order text)
RETURNS jumia_order_private.work_overlap LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE prior_lease jumia_order_private.lease; r jumia_order_private.work_import; m jumia_order_private.member;
  n jumia_order_private.notification_receipt; outcome jumia_order_private.sa_notification_outcome;
BEGIN
  SELECT h.* INTO prior_lease FROM jumia_order_private.work_window w JOIN jumia_order_private.lease h ON h.id=w.active_lease_id
    WHERE w.integration_id=l.integration_id AND w.id<>l.work_window_id AND w.finished_at IS NOT NULL
      AND w.verified_lease_id=h.id AND w.manifest_attested AND w.superseded_by IS NULL AND h.state='finished'
      AND h.work_window_id=w.id AND EXISTS(SELECT FROM jumia_order_private.work_import x WHERE x.window_id=w.id AND x.order_id=p_order)
    ORDER BY h.upper_cursor DESC,w.id LIMIT 1 FOR SHARE OF w,h NOWAIT;
  IF NOT FOUND OR prior_lease.upper_cursor>l.prior_cursor OR ROW(prior_lease.merchant_id,prior_lease.integration_id,prior_lease.authorization_id,
      prior_lease.environment,prior_lease.shop_id,prior_lease.marketplace_key,prior_lease.country_code,prior_lease.revision,prior_lease.grant_xmin)
    IS DISTINCT FROM ROW(l.merchant_id,l.integration_id,l.authorization_id,l.environment,l.shop_id,l.marketplace_key,l.country_code,
      l.revision,l.grant_xmin) THEN RETURN NULL; END IF;
  SELECT r0.* INTO r FROM jumia_order_private.work_import r0 WHERE r0.window_id=prior_lease.work_window_id AND r0.order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_order_private.verify_work_import(prior_lease,r) IS NOT TRUE THEN RETURN NULL; END IF;
  m:=jumia_order_private.work_cache_receipt(prior_lease,r); IF m.cache_id IS NULL THEN RETURN NULL; END IF;
  SELECT n0.* INTO n FROM jumia_order_private.notification_receipt n0 WHERE n0.environment=l.environment
    AND n0.merchant_id=l.merchant_id AND n0.shop_id=l.shop_id AND n0.marketplace_key=l.marketplace_key AND n0.order_id=p_order
    AND n0.baci_order_id=r.canonical_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF n.delivered_at<=clock_timestamp() THEN outcome:='delivered';
  ELSIF n.delivered_at IS NULL
    AND jumia_order_private.sa_expo_negative_matches(l,n,prior_lease.work_window_id) IS TRUE
    AND EXISTS(SELECT FROM public.jumia_orders j WHERE j.id=m.cache_id AND j.notification_sent IS FALSE)
    THEN outcome:='no-reachable-devices';
  ELSE RETURN NULL;
  END IF;
  RETURN ROW(l.work_window_id,p_order,prior_lease.work_window_id,m.cache_id,m.cache_xmin,n.attempt_id,outcome)::jumia_order_private.work_overlap;
END $$;

CREATE OR REPLACE FUNCTION jumia_order_private.recheck_work_overlap_cache(l jumia_order_private.lease,p_order text,p_canonical uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE h jumia_order_private.work_overlap; n jumia_order_private.notification_receipt;
BEGIN
  SELECT x.* INTO h FROM jumia_order_private.work_overlap x WHERE x.window_id=l.work_window_id AND x.order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_orders j JOIN jumia_order_private.cache_binding b ON b.cache_id=j.id
    WHERE j.id=h.cache_id AND j.xmin=h.cache_xmin AND j.baci_order_id=p_canonical AND j.merchant_id=l.merchant_id
      AND j.jumia_order_id=p_order AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key
      AND b.baci_order_id=p_canonical AND b.order_id=p_order AND b.environment=l.environment AND b.merchant_id=l.merchant_id
      AND b.integration_id=l.integration_id AND b.authorization_id=l.authorization_id AND b.shop_id=l.shop_id
      AND b.marketplace_key=l.marketplace_key AND b.country_code=l.country_code
      AND (h.notification_outcome='delivered' OR j.notification_sent IS FALSE) FOR UPDATE OF j NOWAIT FOR SHARE OF b NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT n0.* INTO n FROM jumia_order_private.notification_receipt n0 WHERE n0.attempt_id=h.delivery_attempt_id AND n0.environment=l.environment
    AND n0.merchant_id=l.merchant_id AND n0.shop_id=l.shop_id AND n0.marketplace_key=l.marketplace_key AND n0.order_id=p_order
    AND n0.baci_order_id=p_canonical FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  IF h.notification_outcome='delivered' THEN RETURN (n.delivered_at<=clock_timestamp()) IS TRUE; END IF;
  RETURN jumia_order_private.sa_expo_negative_matches(l,n,h.predecessor_window_id) IS TRUE;
END $$;

-- Shared scoped verdict for current reads and completion. No new attempt or
-- rebinding; renewal does not need a new, current-generation attempt receipt.
CREATE FUNCTION jumia_order_private.sa_expo_current_negative(l jumia_order_private.lease,r jumia_order_private.work_import,
  m jumia_order_private.member,n jumia_order_private.notification_receipt,h jumia_order_private.work_overlap)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
BEGIN
  RETURN (m.cache_id IS NOT NULL AND r.canonical_id=n.baci_order_id AND n.delivered_at IS NULL
    AND (h.window_id IS NULL OR (h.delivery_attempt_id=n.attempt_id AND h.notification_outcome='no-reachable-devices'))
    AND EXISTS(SELECT FROM public.jumia_orders j WHERE j.id=m.cache_id AND j.notification_sent IS FALSE)
    AND jumia_order_private.sa_expo_negative_matches(l,n,coalesce(h.predecessor_window_id,l.work_window_id))) IS TRUE;
END $$;

CREATE OR REPLACE FUNCTION jumia_order_private.work_member_status(l jumia_order_private.lease,p_order text) RETURNS text
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE r jumia_order_private.work_import; m jumia_order_private.member; n jumia_order_private.notification_receipt;
  predecessor boolean; h jumia_order_private.work_overlap;
BEGIN
  SELECT x.* INTO r FROM jumia_order_private.work_import x WHERE x.window_id=l.work_window_id AND x.order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN 'pending'; END IF;
  IF jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  m:=jumia_order_private.work_cache_receipt(l,r);
  IF m.cache_id IS NULL THEN
    predecessor:=jumia_order_private.recheck_work_overlap_cache(l,p_order,r.canonical_id);
    IF predecessor THEN RETURN 'pending'; END IF;
    IF predecessor IS FALSE THEN RAISE lock_not_available; END IF;
  END IF;
  SELECT x.* INTO h FROM jumia_order_private.work_overlap x WHERE x.window_id=l.work_window_id AND x.order_id=p_order FOR SHARE NOWAIT;
  SELECT x.* INTO n FROM jumia_order_private.notification_receipt x WHERE x.environment=l.environment AND x.merchant_id=l.merchant_id
    AND x.shop_id=l.shop_id AND x.marketplace_key=l.marketplace_key AND x.order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN
    IF (m.cache_id IS NOT NULL AND EXISTS (SELECT FROM public.jumia_orders j WHERE j.id=m.cache_id AND j.notification_sent IS TRUE))
      OR h.window_id IS NOT NULL THEN RAISE lock_not_available; END IF;
    RETURN 'pending';
  END IF;
  IF m.cache_id IS NULL OR n.baci_order_id<>r.canonical_id OR (h.window_id IS NOT NULL AND h.delivery_attempt_id<>n.attempt_id)
    THEN RAISE lock_not_available; END IF;
  IF n.delivered_at IS NULL THEN
    IF jumia_order_private.sa_expo_current_negative(l,r,m,n,h) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  ELSIF n.delivered_at>clock_timestamp() OR (h.window_id IS NOT NULL AND h.notification_outcome<>'delivered') THEN RAISE lock_not_available;
  END IF;
  RETURN 'completed';
END $$;

CREATE FUNCTION jumia_order_private.read_sa_expo_negative(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
DECLARE l jumia_order_private.lease; r jumia_order_private.work_import; m jumia_order_private.member;
  n jumia_order_private.notification_receipt; h jumia_order_private.work_overlap; ref jsonb;
BEGIN
  IF current_setting('transaction_read_only')<>'off' OR octet_length(p_request->>'jumiaOrderId') NOT BETWEEN 1 AND 256 THEN RETURN NULL; END IF;
  l:=jumia_order_private.lock_work_lease((p_request->>'leaseId')::uuid);
  IF l.id IS NULL OR l.authorization_id IS NULL OR l.oauth_family_id IS NOT NULL OR NOT EXISTS(
    SELECT FROM jumia_order_private.work_window w JOIN jumia_order_private.work_member wm ON wm.window_id=w.id
      WHERE w.id=l.work_window_id AND w.verified_lease_id=l.id AND w.manifest_attested AND wm.order_id=p_request->>'jumiaOrderId')
    THEN RETURN NULL; END IF;
  SELECT x.* INTO r FROM jumia_order_private.work_import x WHERE x.window_id=l.work_window_id
    AND x.order_id=p_request->>'jumiaOrderId' AND x.canonical_id=(p_request->>'canonicalId')::uuid FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RETURN NULL; END IF;
  ref:=jsonb_build_object('leaseId',l.id,'jumiaOrderId',r.order_id,'canonicalId',r.canonical_id);
  IF p_request IS DISTINCT FROM ref THEN RETURN NULL; END IF;
  m:=jumia_order_private.work_cache_receipt(l,r);
  IF m.cache_id IS NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO h FROM jumia_order_private.work_overlap x WHERE x.window_id=l.work_window_id AND x.order_id=r.order_id FOR SHARE NOWAIT;
  SELECT x.* INTO n FROM jumia_order_private.notification_receipt x WHERE x.environment=l.environment AND x.merchant_id=l.merchant_id
    AND x.shop_id=l.shop_id AND x.marketplace_key=l.marketplace_key AND x.order_id=r.order_id AND x.baci_order_id=r.canonical_id FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_order_private.sa_expo_current_negative(l,r,m,n,h) IS NOT TRUE
    OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN ref||'{"status":"no-reachable-devices"}';
END $$;

-- Keep the large bound-cache write and Task 2 dispatcher byte-for-byte except
-- for the exact output marker and read-only SA dispatch. Missing or repeated
-- anchors fail the migration; original function signatures and ACLs survive.
DO $patch$
DECLARE target regprocedure; source text; anchor text; replacement text;
BEGIN
  FOR target,anchor,replacement IN SELECT * FROM (VALUES
    ('jumia_order_private.import_work_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb)'::regprocedure,
     'jsonb_build_object(''notification_sent'',h.cache_id IS NOT NULL)',
     'jsonb_build_object(''notification_sent'',h.notification_outcome IS NOT DISTINCT FROM ''delivered'')'),
    ('jumia_order_private.import_work_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb)'::regprocedure,
     'notification_sent=true WHERE id=h.cache_id',
     'notification_sent=expected.notification_sent WHERE id=h.cache_id'),
    ('jumia_order_private.order_expo_terminal(text,jsonb)'::regprocedure,
     'SELECT * INTO att FROM jumia_order_private.lock_expo_order_attempt',
     $read$IF p_action='read' AND EXISTS(SELECT FROM jumia_order_private.lease l WHERE l.id=(s->>'leaseId')::uuid
    AND l.authorization_id IS NOT NULL AND l.oauth_family_id IS NULL) THEN
    RETURN jumia_order_private.read_sa_expo_negative(p_request);
  END IF;
  SELECT * INTO att FROM jumia_order_private.lock_expo_order_attempt$read$)
  ) p(f,a,r) LOOP
    source:=pg_catalog.pg_get_functiondef(target);
    IF cardinality(string_to_array(source,anchor))<>2 THEN RAISE EXCEPTION 'unexpected SA Expo overlap definition in %',target; END IF;
    EXECUTE replace(source,anchor,replacement);
  END LOOP;
END $patch$;

REVOKE ALL ON TYPE jumia_order_private.sa_notification_outcome FROM PUBLIC;
REVOKE ALL ON FUNCTION jumia_order_private.sa_expo_negative_origin(jumia_order_private.lease,jumia_order_private.notification_receipt),
  jumia_order_private.sa_expo_negative_matches(jumia_order_private.lease,jumia_order_private.notification_receipt,uuid),
  jumia_order_private.sa_expo_current_negative(jumia_order_private.lease,jumia_order_private.work_import,
    jumia_order_private.member,jumia_order_private.notification_receipt,jumia_order_private.work_overlap),
  jumia_order_private.read_sa_expo_negative(jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,
    jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
