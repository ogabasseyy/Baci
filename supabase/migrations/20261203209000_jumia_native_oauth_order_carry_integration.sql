-- Dormant exact OAuth carry-aware manifest only. Finish and durable carry
-- writes remain separate. Never classify signed SA state as OAuth evidence.
BEGIN;

CREATE INDEX jumia_native_oauth_effect_logical_history
  ON jumia_order_private.native_oauth_order_effect(environment,merchant_id,shop_id,order_id);
CREATE INDEX jumia_native_oauth_effect_lease
  ON jumia_order_private.native_oauth_order_effect(lease_id);

-- An attester with existing current effects stays held. Use exact retained
-- readback, never a fallback after a failed/unknown readback or work result.
ALTER FUNCTION jumia_order_private.attest_native_oauth_order_window(jsonb)
  RENAME TO persist_native_oauth_order_manifest_v1;

CREATE OR REPLACE FUNCTION jumia_order_private.native_oauth_manifest_has_effects(l jumia_order_private.lease,p_members jsonb)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM jumia_order_private.work_import r WHERE r.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.work_cache_frame f WHERE f.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.work_overlap o WHERE o.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.window_id=l.work_window_id OR k.lease_id=l.id)
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_effect e WHERE e.window_id=l.work_window_id OR e.lease_id=l.id)
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_attempt n
      WHERE n.window_id=l.work_window_id OR n.lease_id=l.id)
    OR EXISTS(SELECT FROM jumia_order_private.lease h JOIN jumia_order_private.member m ON m.lease_id=h.id
      WHERE h.work_window_id=l.work_window_id)
    OR EXISTS(SELECT FROM (
      SELECT a.value->>'orderId' AS id FROM jsonb_array_elements(p_members) a(value)
      UNION ALL
      SELECT m.order_id FROM jumia_order_private.work_member m WHERE m.window_id=l.work_window_id
    ) ids JOIN jumia_order_private.notification_receipt n ON n.environment=l.environment AND n.merchant_id=l.merchant_id
      AND jumia_order_private.legacy_notification_shop_uuid(n.shop_id)=l.shop_id::uuid AND n.order_id=ids.id COLLATE "C")
$$;

-- Fixed structural guard shared by retained readback and active-only finish.
-- Neither a foreign row nor a second proof kind may hide outside its normal
-- window pointer. Physical witnesses are independently pinned per member.
CREATE FUNCTION jumia_order_private.native_oauth_order_has_crossed_effects(l jumia_order_private.lease)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS(SELECT FROM jumia_order_private.work_cache_frame f WHERE f.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.work_overlap o WHERE o.window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.lease h JOIN jumia_order_private.member m ON m.lease_id=h.id
      WHERE h.work_window_id=l.work_window_id)
    OR EXISTS(SELECT FROM jumia_order_private.work_import r
      LEFT JOIN jumia_order_private.native_oauth_order_effect e ON e.window_id=r.window_id AND e.order_id=r.order_id
      LEFT JOIN jumia_order_private.work_member m ON m.window_id=r.window_id AND m.order_id=r.order_id
      WHERE r.window_id=l.work_window_id AND (e.canonical_id IS DISTINCT FROM r.canonical_id OR m.country_code IS NULL
        OR ROW(e.lease_id,e.merchant_id,e.integration_id,e.environment,e.shop_id,e.family_id,e.country_code)
          IS DISTINCT FROM ROW(l.id,l.merchant_id,l.integration_id,l.environment,l.shop_id::uuid,l.oauth_family_id,m.country_code)))
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_effect e
      LEFT JOIN jumia_order_private.work_import r ON r.window_id=e.window_id AND r.order_id=e.order_id
      WHERE (e.window_id=l.work_window_id OR e.lease_id=l.id)
        AND (e.window_id<>l.work_window_id OR e.lease_id<>l.id OR r.order_id IS NULL))
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k
      LEFT JOIN jumia_order_private.work_member m ON m.window_id=k.window_id AND m.order_id=k.order_id
      LEFT JOIN jumia_order_private.native_oauth_order_effect e ON e.window_id=k.window_id AND e.order_id=k.order_id
      WHERE (k.window_id=l.work_window_id OR k.lease_id=l.id)
        AND (k.window_id<>l.work_window_id OR k.lease_id<>l.id OR k.country_code IS DISTINCT FROM m.country_code
          OR e.order_id IS NOT NULL))
    OR EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_attempt a
      WHERE (a.window_id=l.work_window_id OR a.lease_id=l.id) AND NOT EXISTS(
        SELECT FROM jumia_order_private.native_oauth_order_effect e
        WHERE e.window_id=l.work_window_id AND e.lease_id=l.id AND e.order_id=a.order_id AND
          ROW(a.window_id,a.lease_id,a.environment,a.merchant_id,a.shop_id,a.integration_id,
            a.family_id,a.country_code,a.canonical_id,a.cache_id) IS NOT DISTINCT FROM
          ROW(e.window_id,e.lease_id,e.environment,e.merchant_id,e.shop_id,e.integration_id,
            e.family_id,e.country_code,e.canonical_id,e.cache_id)))
$$;

CREATE OR REPLACE FUNCTION jumia_order_private.read_back_native_oauth_order_manifest(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  request_keys constant text[]:=ARRAY['leaseId','credentialVersion','scope','priorCursor','updatedAfter','updatedBefore','members'];
  member_keys constant text[]:=ARRAY['orderId','updatedAt','listingFingerprint','totalItems','countryCode'];
  whitespace constant text:=U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  l jumia_order_private.lease; w jumia_order_private.work_window;
  members jsonb; member_row record; proof record; response jsonb; sampled timestamptz;
  completed text[]:='{}'; prior jumia_order_private.native_oauth_notification_attempt;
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

  IF jumia_order_private.native_oauth_order_has_crossed_effects(l) IS NOT FALSE THEN RETURN NULL; END IF;
  FOR member_row IN SELECT m.order_id,e AS effect,k.lease_id AS carry_lease FROM jumia_order_private.work_member m
    LEFT JOIN jumia_order_private.native_oauth_order_effect e ON e.window_id=m.window_id AND e.order_id=m.order_id
    LEFT JOIN jumia_order_private.native_oauth_order_carry k ON k.window_id=m.window_id AND k.order_id=m.order_id
    WHERE m.window_id=w.id ORDER BY m.order_id COLLATE "C" FOR SHARE OF m NOWAIT LOOP
    IF (member_row.effect).canonical_id IS NOT NULL THEN
      SELECT * INTO proof FROM jumia_order_private.lock_native_oauth_order_notification(
        l.id,member_row.order_id,(member_row.effect).canonical_id);
      IF NOT FOUND OR proof.origin IS DISTINCT FROM member_row.effect
        OR proof.attempt_id IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
        OR EXISTS(SELECT FROM jumia_order_private.cache_binding b WHERE b.cache_id=(member_row.effect).cache_id)
        THEN RETURN NULL; END IF;
    ELSIF member_row.carry_lease IS NOT NULL THEN
      IF jumia_order_private.lock_native_oauth_order_carried_completion(l.id,member_row.order_id) IS NOT TRUE
        THEN RETURN NULL; END IF;
      completed:=array_append(completed,member_row.order_id);
    ELSE
      IF EXISTS(SELECT FROM jumia_order_private.notification_receipt n WHERE n.environment=l.environment
          AND n.merchant_id=l.merchant_id AND n.order_id=member_row.order_id
          AND jumia_order_private.legacy_notification_shop_uuid(n.shop_id)=l.shop_id::uuid) THEN RETURN NULL; END IF;
      SELECT n.* INTO prior FROM jumia_order_private.native_oauth_notification_attempt n
        WHERE n.environment=l.environment AND n.merchant_id=l.merchant_id
          AND n.shop_id=l.shop_id::uuid AND n.order_id=member_row.order_id;
      IF FOUND THEN
        -- Resolve the exact origin underlying 208000's candidate and pin
        -- its old physical proof too. This remains a historical routing
        -- hint; only the carry writer can verify a fresh complete item sample.
        SELECT x.* INTO proof FROM jumia_order_private.find_native_oauth_order_carry_origin(l.id,member_row.order_id) x;
        IF NOT FOUND OR proof.current_lease IS DISTINCT FROM l OR proof.attempt_id IS DISTINCT FROM prior.attempt_id
          OR jumia_order_private.lock_native_oauth_carry_origin_effect(proof.origin) IS NOT TRUE
          OR EXISTS(SELECT FROM public.orders o WHERE o.merchant_id=l.merchant_id AND o.external_source='jumia'
            AND o.external_id COLLATE "C"=member_row.order_id AND o.id<>prior.canonical_id)
          THEN RETURN NULL; END IF;
        completed:=array_append(completed,member_row.order_id);
      ELSIF EXISTS(SELECT FROM public.jumia_orders j WHERE j.jumia_order_id COLLATE "C"=member_row.order_id)
        OR EXISTS(SELECT FROM public.orders o WHERE o.merchant_id=l.merchant_id AND o.external_source='jumia'
          AND o.external_id COLLATE "C"=member_row.order_id)
        OR EXISTS(SELECT FROM jumia_order_private.native_oauth_order_effect e WHERE e.environment=l.environment
          AND e.merchant_id=l.merchant_id AND e.shop_id=l.shop_id::uuid AND e.order_id=member_row.order_id)
        THEN RETURN NULL;
      END IF;
    END IF;
  END LOOP;

  SELECT p_request||jsonb_build_object('status','ready','members',coalesce(jsonb_agg(
    a.v||jsonb_build_object('status',CASE WHEN (a.v->>'orderId') COLLATE "C"=ANY(completed) THEN 'completed' ELSE 'pending' END)
    ORDER BY a.n),'[]'::jsonb))
    INTO response FROM jsonb_array_elements(members) WITH ORDINALITY a(v,n);
  IF jumia_order_private.lock_native_oauth_order_lease(l.id) IS DISTINCT FROM l THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<l.opened_at OR sampled>=l.expires_at THEN RETURN NULL; END IF;
  RETURN response;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

-- Keep the exact 202000 first-write and overflow contract. Roll back that
-- provisional mutation if a certified ready projection cannot be returned.
CREATE FUNCTION jumia_order_private.attest_native_oauth_order_window(p_request jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE reply jsonb;
BEGIN
  reply:=jumia_order_private.persist_native_oauth_order_manifest_v1(p_request);
  IF reply->>'status' IS DISTINCT FROM 'ready' THEN RETURN reply; END IF;
  reply:=jumia_order_private.read_back_native_oauth_order_manifest(p_request);
  IF reply IS NULL THEN RAISE lock_not_available; END IF;
  RETURN reply;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.native_oauth_order_has_crossed_effects(jumia_order_private.lease),
  jumia_order_private.attest_native_oauth_order_window(jsonb)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMENT ON FUNCTION jumia_order_private.attest_native_oauth_order_window(jsonb) IS
  'Owner-only exact first OAuth attestation and status projection; completion hints do not authorize effects.';
COMMENT ON FUNCTION jumia_order_private.read_back_native_oauth_order_manifest(jsonb) IS
  'Owner-only exact same-generation manifest; certified ancestry observations alone are not current carry proof.';
COMMIT;
