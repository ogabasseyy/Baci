-- Dormant, owner-only OAuth order manifest. No import, cache, delivery,
-- coverage advancement, renewal, provider transport, or signing authority.
BEGIN;

ALTER TABLE jumia_order_private.work_member ADD COLUMN country_code text COLLATE "C"
  CHECK (country_code IN ('CI','DZ','EG','GH','KE','MA','NG','SN','TN','UG','ZA'));

CREATE FUNCTION jumia_order_private.lock_native_oauth_order_lease(p_lease uuid)
RETURNS jumia_order_private.lease LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE w jumia_order_private.work_window; l jumia_order_private.lease;
  c jumia_order_private.native_checkpoint; used jumia_order_private.native_observation_use;
  sealed_scope jsonb; observed record; sampled timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    THEN RETURN NULL; END IF;
  -- Existing window -> lease -> merchant/ordered source lock order. The
  -- immutable use supplies the seal ID; neither the request nor a fresh
  -- proof against a later revision can authorize this lease.
  SELECT * INTO w FROM jumia_order_private.work_window WHERE active_lease_id=p_lease
    AND finished_at IS NULL AND superseded_by IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease AND work_window_id=w.id AND integration_id=w.integration_id
    AND state='open' AND oauth_family_id IS NOT NULL AND authorization_id IS NULL AND country_code IS NULL
    AND marketplace_key='oauth' AND NOT page_complete FOR UPDATE NOWAIT;
  IF NOT FOUND OR clock_timestamp() NOT BETWEEN l.opened_at AND l.expires_at THEN RETURN NULL; END IF;
  SELECT * INTO used FROM jumia_order_private.native_observation_use WHERE lease_id=l.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  sealed_scope:=jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'shopId',l.shop_id,
    'environment',l.environment,'connectionType','oauth','familyId',l.oauth_family_id,'grantRevision',l.revision::text);
  SELECT * INTO observed FROM jumia_order_private.read_native_oauth_order_observation(used.observation_id,sealed_scope);
  IF NOT FOUND OR observed.integration_stamp IS DISTINCT FROM used.integration_stamp
    OR observed.grant_stamp IS DISTINCT FROM used.grant_stamp OR observed.expires_at IS DISTINCT FROM l.expires_at
    OR observed.order_countries IS DISTINCT FROM l.order_countries THEN RETURN NULL; END IF;

  SELECT x.* INTO c FROM jumia_order_private.native_checkpoint x
    JOIN jumia_order_private.native_observation_use e ON e.observation_id=x.enrollment_observation_id
      AND e.lease_id IS NULL AND e.prior_completed_lease_id IS NULL
    WHERE x.integration_id=l.integration_id AND (x.scope-'grantRevision')=(sealed_scope-'grantRevision')
      AND (x.scope->>'grantRevision')::bigint<=l.revision AND x.enrollment_observation_id<>used.observation_id
    FOR SHARE OF x,e NOWAIT;
  IF NOT FOUND OR c.completed_lease_id IS DISTINCT FROM used.prior_completed_lease_id
    OR l.prior_cursor IS DISTINCT FROM coalesce(c.completed_cursor,c.first_floor)
    OR w.lower_cursor IS DISTINCT FROM greatest(c.first_floor,l.prior_cursor-interval '10 minutes')
    OR l.upper_cursor<=l.prior_cursor OR l.upper_cursor>l.prior_cursor+interval '1 day' THEN RETURN NULL; END IF;
  PERFORM FROM public.marketplace_integrations i JOIN jumia_oauth_private.family f
    ON f.id=l.oauth_family_id AND f.merchant_id=i.merchant_id AND f.environment=l.environment AND f.revision=l.revision
    WHERE i.id=l.integration_id AND i.merchant_id=l.merchant_id AND i.xmin=l.integration_xmin AND f.xmin=l.grant_xmin
      AND i.platform='jumia' AND i.is_active AND i.jumia_authorization_id IS NULL AND i.connection_method='oauth'
      AND i.shop_id COLLATE "C"=l.shop_id AND i.marketplace_key COLLATE "C"='oauth' AND i.sync_config=l.prior_config;
  IF NOT FOUND THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<l.opened_at OR sampled>=l.expires_at
    OR private.merchant_has_marketplace_sync_v1(l.merchant_id,sampled) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN l;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

-- Internal checks used only after the exact active window is locked. The
-- caller validates and bounds the supplied array before invoking either.
CREATE FUNCTION jumia_order_private.native_oauth_manifest_matches(p_window uuid,p_members jsonb)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT jsonb_array_length(p_members)=(SELECT count(*) FROM (
    SELECT FROM jumia_order_private.work_member WHERE window_id=p_window LIMIT 1001) bounded)
    AND jsonb_array_length(p_members)=(SELECT count(*)
      FROM jsonb_array_elements(p_members) a(value) JOIN jumia_order_private.work_member m
      ON m.window_id=p_window AND m.order_id=(a.value->>'orderId') COLLATE "C"
        AND m.country_code=(a.value->>'countryCode') COLLATE "C" AND m.updated_at_text=a.value->>'updatedAt'
        AND m.listing_fingerprint=a.value->>'listingFingerprint' AND m.total_items=(a.value->>'totalItems')::integer)
$$;

CREATE FUNCTION jumia_order_private.native_oauth_manifest_has_effects(l jumia_order_private.lease,p_members jsonb)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM jumia_order_private.work_import r WHERE r.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.work_cache_frame f WHERE f.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.work_overlap o WHERE o.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.lease h JOIN jumia_order_private.member m ON m.lease_id=h.id
      WHERE h.work_window_id=l.work_window_id)
    OR EXISTS(SELECT FROM (
      SELECT a.value->>'orderId' AS id FROM jsonb_array_elements(p_members) a(value)
      UNION ALL
      SELECT m.order_id FROM jumia_order_private.work_member m WHERE m.window_id=l.work_window_id
    ) ids JOIN jumia_order_private.notification_receipt n ON n.environment=l.environment AND n.merchant_id=l.merchant_id
      AND n.shop_id=l.shop_id AND n.marketplace_key=l.marketplace_key AND n.order_id=ids.id COLLATE "C")
$$;

CREATE FUNCTION jumia_order_private.attest_native_oauth_order_window(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  allowed_keys constant text[]:=ARRAY['leaseId','credentialVersion','scope','priorCursor','updatedAfter','updatedBefore','members'];
  member_keys constant text[]:=ARRAY['orderId','updatedAt','listingFingerprint','totalItems','countryCode'];
  l jumia_order_private.lease; current_lease jumia_order_private.lease; w jumia_order_private.work_window;
  members jsonb; response jsonb; expected_attested boolean; expected_verification uuid; expected_marker text;
  supplied integer; min_items numeric; max_items numeric; total_items numeric; over_limit text; ready boolean:=false;
  finished timestamptz;
BEGIN
  IF jsonb_typeof(p_request)<>'object' OR octet_length(p_request::text)>1048576
    OR NOT p_request ?& allowed_keys OR p_request-allowed_keys<>'{}'::jsonb THEN RETURN NULL; END IF;
  members:=p_request->'members';
  IF jsonb_typeof(members)<>'array' OR jsonb_array_length(members)>1001 THEN RETURN NULL; END IF;
  l:=jumia_order_private.lock_native_oauth_order_lease((p_request->>'leaseId')::uuid);
  IF l.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO STRICT w FROM jumia_order_private.work_window WHERE id=l.work_window_id;
  IF p_request->'leaseId' IS DISTINCT FROM to_jsonb(l.id)
    OR p_request->'credentialVersion' IS DISTINCT FROM to_jsonb(l.revision::text)
    OR p_request->'scope' IS DISTINCT FROM jsonb_build_object('merchantId',l.merchant_id,
      'integrationId',l.integration_id,'shopId',l.shop_id,'countryCode',NULL,'marketplaceKey','oauth',
      'authorizationId',NULL,'environment',l.environment,'oauthAuthority',jsonb_build_object(
        'connectionType','oauth','shopId',l.shop_id,'familyId',l.oauth_family_id,
        'credentialVersion',l.revision::text,'orderCountries',l.order_countries))
    OR p_request->'priorCursor' IS DISTINCT FROM to_jsonb(to_char(l.prior_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    OR p_request->'updatedAfter' IS DISTINCT FROM to_jsonb(to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    OR p_request->'updatedBefore' IS DISTINCT FROM to_jsonb(to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    THEN RETURN NULL; END IF;

  supplied:=jsonb_array_length(members);
  IF EXISTS(SELECT FROM jsonb_array_elements(members) a(value) WHERE jsonb_typeof(a.value)<>'object'
      OR NOT a.value ?& member_keys OR a.value-member_keys<>'{}'::jsonb
      OR jsonb_typeof(a.value->'orderId')<>'string' OR jsonb_typeof(a.value->'updatedAt')<>'string'
      OR jsonb_typeof(a.value->'listingFingerprint')<>'string' OR jsonb_typeof(a.value->'countryCode')<>'string'
      OR NOT l.order_countries ? (a.value->>'countryCode')
      OR jsonb_typeof(a.value->'totalItems')<>'number' OR (a.value->>'totalItems') COLLATE "C" !~ '^(0|[1-9][0-9]{0,15})$'
      OR (a.value->>'totalItems')::numeric>9007199254740991
      OR octet_length(a.value->>'orderId') NOT BETWEEN 1 AND 256
      OR a.value->>'orderId'<>btrim(a.value->>'orderId',
        U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
      OR octet_length(a.value->>'updatedAt') NOT BETWEEN 1 AND 256
      OR (a.value->>'updatedAt') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
      OR octet_length(a.value->>'listingFingerprint')<>74
      OR (a.value->>'listingFingerprint') COLLATE "C" !~ '^v1:sha256:[0-9a-f]{64}$')
    OR supplied<>(SELECT count(DISTINCT (a.value->>'orderId') COLLATE "C") FROM jsonb_array_elements(members) a(value))
    THEN RETURN NULL; END IF;
  -- Compare exact seconds and nonzero fractional part at the upper bound;
  -- PostgreSQL rounds timestamps to microseconds. Retain original wire text.
  IF EXISTS(SELECT FROM jsonb_array_elements(members) a(value)
    CROSS JOIN LATERAL (SELECT regexp_replace(a.value->>'updatedAt','\.[0-9]+','')::timestamptz AS sec) t
    WHERE t.sec NOT BETWEEN w.lower_cursor AND l.upper_cursor
      OR (t.sec=l.upper_cursor AND (a.value->>'updatedAt') ~ '\.[0-9]*[1-9]')) THEN RETURN NULL; END IF;
  IF jumia_order_private.native_oauth_manifest_has_effects(l,members) IS NOT FALSE
    OR (NOT w.manifest_attested AND (w.verified_lease_id IS NOT NULL OR EXISTS(
      SELECT FROM jumia_order_private.work_member m WHERE m.window_id=w.id))) THEN RETURN NULL; END IF;

  SELECT min(n),max(n),sum(n) INTO min_items,max_items,total_items
    FROM (SELECT (a.value->>'totalItems')::numeric AS n FROM jsonb_array_elements(members) a(value)) counts;
  over_limit:=CASE WHEN supplied=1001 THEN 'manifest_limit' WHEN min_items<1 OR max_items>128 THEN 'member_item_limit'
    WHEN total_items>10000 THEN 'item_budget' END;
  expected_attested:=w.manifest_attested;
  IF over_limit IS NOT NULL THEN
    expected_marker:=CASE WHEN over_limit<>'member_item_limit' THEN over_limit END;
    response:=jsonb_build_object('status','held','reason',over_limit);
  ELSIF NOT w.manifest_attested OR jumia_order_private.native_oauth_manifest_matches(w.id,members) THEN
    IF NOT w.manifest_attested THEN
      INSERT INTO jumia_order_private.work_member(window_id,order_id,updated_at_text,listing_fingerprint,total_items,country_code)
        SELECT w.id,a.value->>'orderId',a.value->>'updatedAt',a.value->>'listingFingerprint',
          (a.value->>'totalItems')::integer,a.value->>'countryCode' FROM jsonb_array_elements(members) a(value);
    END IF;
    expected_attested:=true;
    expected_verification:=l.id;
    ready:=true;
    SELECT p_request||jsonb_build_object('status','ready','members',
      coalesce(jsonb_agg(a.value||'{"status":"pending"}'::jsonb ORDER BY a.ordinality),'[]'::jsonb))
      INTO response FROM jsonb_array_elements(members) WITH ORDINALITY a(value,ordinality);
  END IF;
  -- A different valid, exact-scope listing cannot leave the old generation
  -- verified. Keep the original members and bounds; malformed/stale requests
  -- and unexplained effects never reach this write.
  UPDATE jumia_order_private.work_window x SET manifest_attested=expected_attested,
    verified_lease_id=expected_verification,overflow_reason=expected_marker WHERE x.id=w.id
    AND ROW(x.manifest_attested,x.verified_lease_id,x.overflow_reason)
      IS DISTINCT FROM ROW(expected_attested,expected_verification,expected_marker);
  current_lease:=jumia_order_private.lock_native_oauth_order_lease(l.id);
  IF current_lease IS DISTINCT FROM l OR NOT EXISTS(SELECT FROM jumia_order_private.work_window x
    WHERE x.id=w.id AND x.lower_cursor=w.lower_cursor AND x.manifest_attested=expected_attested
      AND x.verified_lease_id IS NOT DISTINCT FROM expected_verification AND x.overflow_reason IS NOT DISTINCT FROM expected_marker)
    OR (ready AND jumia_order_private.native_oauth_manifest_matches(w.id,members) IS NOT TRUE)
    OR jumia_order_private.native_oauth_manifest_has_effects(l,members) IS NOT FALSE THEN RAISE lock_not_available; END IF;
  finished:=clock_timestamp();
  IF finished<l.opened_at OR finished>=l.expires_at
    OR private.merchant_has_marketplace_sync_v1(l.merchant_id,finished) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN response;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.lock_native_oauth_order_lease(uuid),
  jumia_order_private.native_oauth_manifest_matches(uuid,jsonb),
  jumia_order_private.native_oauth_manifest_has_effects(jumia_order_private.lease,jsonb),
  jumia_order_private.attest_native_oauth_order_window(jsonb)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.attest_native_oauth_order_window(jsonb) IS
  'Owner-only exact country-bearing manifest; ready members are pending, never import or delivery evidence.';
COMMIT;
