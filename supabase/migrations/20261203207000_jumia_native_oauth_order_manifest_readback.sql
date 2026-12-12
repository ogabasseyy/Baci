-- Owner-only readback of an already verified native OAuth generation.
-- No manifest, effects, delivery, checkpoint, or signer state is changed.
BEGIN;

-- The stable external send key already has a primary key. Separately index
-- both origin pointers so unexpected attempts cannot hide outside that key
-- and a bounded manifest does not require scanning other tenants' history.
CREATE INDEX jumia_native_oauth_notification_attempt_window
  ON jumia_order_private.native_oauth_notification_attempt(window_id);
CREATE INDEX jumia_native_oauth_notification_attempt_lease
  ON jumia_order_private.native_oauth_notification_attempt(lease_id);

CREATE FUNCTION jumia_order_private.read_back_native_oauth_order_manifest(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  request_keys constant text[]:=ARRAY['leaseId','credentialVersion','scope','priorCursor','updatedAfter','updatedBefore','members'];
  member_keys constant text[]:=ARRAY['orderId','updatedAt','listingFingerprint','totalItems','countryCode'];
  whitespace constant text:=U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  l jumia_order_private.lease; w jumia_order_private.work_window;
  members jsonb; member_row record; proof record; response jsonb; sampled timestamptz;
BEGIN
  IF jsonb_typeof(p_request)<>'object' OR octet_length(p_request::text)>1048576
    OR NOT p_request ?& request_keys OR p_request-request_keys<>'{}'::jsonb
    OR jsonb_typeof(p_request->'leaseId')<>'string'
    OR (p_request->>'leaseId') COLLATE "C" !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR (p_request->>'leaseId') IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
    THEN RETURN NULL; END IF;
  members:=p_request->'members';
  IF jsonb_typeof(members)<>'array' OR jsonb_array_length(members)>1000 THEN RETURN NULL; END IF;
  -- Use the existing window -> lease -> merchant/source locks first.
  l:=jumia_order_private.lock_native_oauth_order_lease((p_request->>'leaseId')::uuid);
  IF l.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE id=l.work_window_id
    AND active_lease_id=l.id AND manifest_attested AND verified_lease_id=l.id
    AND finished_at IS NULL AND superseded_by IS NULL AND overflow_reason IS NULL;
  IF NOT FOUND OR p_request->'leaseId' IS DISTINCT FROM to_jsonb(l.id)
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

  IF EXISTS(SELECT FROM jsonb_array_elements(members) a(v) WHERE jsonb_typeof(a.v)<>'object'
    OR NOT a.v ?& member_keys OR a.v-member_keys<>'{}'::jsonb
    OR jsonb_typeof(a.v->'orderId')<>'string' OR jsonb_typeof(a.v->'updatedAt')<>'string'
    OR jsonb_typeof(a.v->'listingFingerprint')<>'string' OR jsonb_typeof(a.v->'countryCode')<>'string'
    OR NOT l.order_countries ? (a.v->>'countryCode')
    OR jsonb_typeof(a.v->'totalItems')<>'number'
    OR (a.v->>'totalItems') COLLATE "C" !~ '^([1-9]|[1-9][0-9]|1[01][0-9]|12[0-8])$'
    OR octet_length(a.v->>'orderId') NOT BETWEEN 1 AND 256
    OR a.v->>'orderId'<>btrim(a.v->>'orderId',whitespace)
    OR octet_length(a.v->>'updatedAt') NOT BETWEEN 1 AND 256
    OR (a.v->>'updatedAt') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
    OR octet_length(a.v->>'listingFingerprint')<>74
    OR (a.v->>'listingFingerprint') COLLATE "C" !~ '^v1:sha256:[0-9a-f]{64}$')
    OR jsonb_array_length(members)<>(SELECT count(DISTINCT (a.v->>'orderId') COLLATE "C") FROM jsonb_array_elements(members) a(v))
    THEN RETURN NULL; END IF;
  -- The matcher may cast counts only after checking shape, uniqueness and all
  -- bounds. Preserve exact timestamp text and do not round past the upper.
  IF (SELECT coalesce(sum((a.v->>'totalItems')::integer),0) FROM jsonb_array_elements(members) a(v))>10000
    OR EXISTS(SELECT FROM jsonb_array_elements(members) a(v)
      CROSS JOIN LATERAL (SELECT regexp_replace(a.v->>'updatedAt','\.[0-9]+','')::timestamptz AS sec) t
      WHERE t.sec NOT BETWEEN w.lower_cursor AND l.upper_cursor
        OR (t.sec=l.upper_cursor AND a.v->>'updatedAt' ~ '\.[0-9]*[1-9]'))
    THEN RETURN NULL; END IF;
  IF jumia_order_private.native_oauth_manifest_matches(w.id,members) IS NOT TRUE THEN RETURN NULL; END IF;

  -- Never adopt signed/legacy receipts or cross-window effect evidence.
  IF EXISTS(SELECT FROM jumia_order_private.work_cache_frame f WHERE f.window_id=w.id)
    OR EXISTS(SELECT FROM jumia_order_private.work_overlap o WHERE o.window_id=w.id)
    OR EXISTS(SELECT FROM jumia_order_private.lease h JOIN jumia_order_private.member m ON m.lease_id=h.id
      WHERE h.work_window_id=w.id)
    OR EXISTS(SELECT FROM jumia_order_private.work_import r
      LEFT JOIN jumia_order_private.native_oauth_order_effect e ON e.window_id=r.window_id AND e.order_id=r.order_id
      LEFT JOIN jumia_order_private.work_member m ON m.window_id=r.window_id AND m.order_id=r.order_id
      WHERE r.window_id=w.id AND (e.lease_id IS DISTINCT FROM l.id OR e.canonical_id IS DISTINCT FROM r.canonical_id
        OR m.country_code IS NULL OR e.country_code IS DISTINCT FROM m.country_code))
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_effect e
      LEFT JOIN jumia_order_private.work_import r ON r.window_id=e.window_id AND r.order_id=e.order_id
      WHERE e.window_id=w.id AND r.order_id IS NULL)
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_attempt a
      WHERE (a.window_id=w.id OR a.lease_id=l.id) AND NOT EXISTS(
        SELECT FROM jumia_order_private.native_oauth_order_effect e
        WHERE e.window_id=w.id AND e.lease_id=l.id AND e.order_id=a.order_id AND
          ROW(a.window_id,a.lease_id,a.environment,a.merchant_id,a.shop_id,a.integration_id,
            a.family_id,a.country_code,a.canonical_id,a.cache_id) IS NOT DISTINCT FROM
          ROW(e.window_id,e.lease_id,e.environment,e.merchant_id,e.shop_id,e.integration_id,
            e.family_id,e.country_code,e.canonical_id,e.cache_id)))
    THEN RETURN NULL; END IF;

  FOR member_row IN SELECT m.order_id,e AS effect FROM jumia_order_private.work_member m
    LEFT JOIN jumia_order_private.native_oauth_order_effect e ON e.window_id=m.window_id AND e.order_id=m.order_id
    WHERE m.window_id=w.id ORDER BY m.order_id COLLATE "C" FOR SHARE OF m NOWAIT LOOP
    IF (member_row.effect).canonical_id IS NOT NULL THEN
      -- 204000's lock-only verifier calls the 203000 physical effect verifier.
      -- An exact pending or delivered receipt is evidence, never a permit.
      SELECT * INTO proof FROM jumia_order_private.lock_native_oauth_order_notification(
        l.id,member_row.order_id,(member_row.effect).canonical_id);
      IF NOT FOUND OR proof.origin IS DISTINCT FROM member_row.effect
        OR proof.attempt_id IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
        OR EXISTS(SELECT FROM jumia_order_private.cache_binding b WHERE b.cache_id=(member_row.effect).cache_id)
        THEN RETURN NULL; END IF;
    ELSE
      -- A member without an exact import must not have any pre-existing
      -- effect under the existing canonical/cache or logical send identities.
      IF EXISTS(SELECT FROM public.jumia_orders j WHERE j.jumia_order_id COLLATE "C"=member_row.order_id)
        OR EXISTS(SELECT FROM public.orders o WHERE o.merchant_id=l.merchant_id AND o.external_source='jumia'
          AND o.external_id COLLATE "C"=member_row.order_id)
        OR EXISTS(SELECT FROM jumia_order_private.notification_receipt n WHERE n.environment=l.environment
          AND n.merchant_id=l.merchant_id AND n.order_id=member_row.order_id
          AND lower(btrim(n.shop_id,whitespace) COLLATE "C")=l.shop_id)
        OR EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_attempt n WHERE n.environment=l.environment
          AND n.merchant_id=l.merchant_id AND n.shop_id=l.shop_id::uuid AND n.order_id=member_row.order_id)
        THEN RETURN NULL; END IF;
    END IF;
  END LOOP;

  SELECT p_request||jsonb_build_object('status','ready','members',
    coalesce(jsonb_agg(a.v||'{"status":"pending"}'::jsonb ORDER BY a.n),'[]'::jsonb))
    INTO response FROM jsonb_array_elements(members) WITH ORDINALITY a(v,n);
  IF jumia_order_private.lock_native_oauth_order_lease(l.id) IS DISTINCT FROM l THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<l.opened_at OR sampled>=l.expires_at THEN RETURN NULL; END IF;
  RETURN response;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.read_back_native_oauth_order_manifest(jsonb)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.read_back_native_oauth_order_manifest(jsonb) IS
  'Owner-only same-generation verified OAuth manifest readback; returns only pending and grants no effect or delivery authority.';
COMMIT;
