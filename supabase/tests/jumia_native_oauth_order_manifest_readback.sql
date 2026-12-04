-- One real issued generation and two country-bearing members; no provider.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql

CREATE FUNCTION pg_temp.oauth_readback_seed(p_ttl bigint DEFAULT 10000) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE imports jsonb:=pg_temp.native_oauth_effect_seed(p_ttl,2);
  l jumia_order_private.lease; w jumia_order_private.work_window;
BEGIN
  SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=(imports->0->>'leaseId')::uuid;
  SELECT * INTO STRICT w FROM jumia_order_private.work_window WHERE id=l.work_window_id;
  RETURN jsonb_build_object('imports',imports,'request',jsonb_build_object(
    'leaseId',l.id,'credentialVersion','1',
    'scope',jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'shopId',l.shop_id,
      'environment','production','marketplaceKey','oauth','countryCode',NULL,'authorizationId',NULL,
      'oauthAuthority',jsonb_build_object('connectionType','oauth','shopId',l.shop_id,'familyId',l.oauth_family_id,
        'credentialVersion','1','orderCountries','["KE","NG"]'::jsonb)),
    'priorCursor','2004-01-01T12:34:56Z','updatedAfter','2004-01-01T12:34:56Z','updatedBefore','2004-01-01T12:40:00Z',
    'members',jsonb_build_array(
      jsonb_build_object('orderId','oauth-effect-ke','updatedAt','2004-01-01T12:36:00.000001Z',
        'listingFingerprint','v1:sha256:'||repeat('b',64),'totalItems',2,'countryCode','KE'),
      jsonb_build_object('orderId','oauth-effect-ng','updatedAt','2004-01-01T12:36:00.000001Z',
        'listingFingerprint','v1:sha256:'||repeat('b',64),'totalItems',1,'countryCode','NG'))));
END $$;

CREATE FUNCTION pg_temp.oauth_readback_import(x jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jumia_order_private.import_native_oauth_order_member_with_cache((x->>'leaseId')::uuid,x->>'orderId',
    x->>'listingFingerprint',x->'projection',x->'items',x->'cacheFrame',x->'effectScope')
$$;

\if :{?oauth_readback_session_setup}
SELECT pg_temp.oauth_readback_seed();
COMMIT;
\else
SAVEPOINT exact_readback;
DO $readback$
DECLARE setup jsonb:=pg_temp.oauth_readback_seed(); request jsonb:=setup->'request'; inputs jsonb:=setup->'imports';
  l uuid:=(request->>'leaseId')::uuid; w uuid; ng jsonb; other jsonb; attempt uuid;
  expected jsonb; altered jsonb; original jsonb; role_name text;
BEGIN
  IF to_regprocedure('jumia_order_private.read_back_native_oauth_order_manifest(jsonb)') IS NULL THEN
    ng:=pg_temp.oauth_readback_import(inputs->0);
    ASSERT ng->>'canonicalId' IS NOT NULL AND jumia_order_private.attest_native_oauth_order_window(request) IS NULL;
    RAISE EXCEPTION 'retained OAuth import is correct but has no fixed same-generation manifest readback';
  END IF;
  SELECT work_window_id INTO STRICT w FROM jumia_order_private.lease WHERE id=l;
  expected:=request||jsonb_build_object('status','ready','members',jsonb_build_array(
    request->'members'->0||'{"status":"pending"}'::jsonb,request->'members'->1||'{"status":"pending"}'::jsonb));
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NOT DISTINCT FROM expected;

  -- An imported member and a genuinely untouched peer are both returned
  -- pending. The retained canonical ID belongs only to the exact import.
  ng:=pg_temp.oauth_readback_import(inputs->0);
  ASSERT ng->>'jumiaOrderId'='oauth-effect-ng' AND ng->>'canonicalId' IS NOT NULL;
  ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL;
  SELECT jsonb_build_array(to_jsonb(x),x.xmin::text,x.ctid::text) INTO STRICT original
    FROM jumia_order_private.work_window x WHERE x.id=w;
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NOT DISTINCT FROM expected;
  ASSERT original=(SELECT jsonb_build_array(to_jsonb(x),x.xmin::text,x.ctid::text)
    FROM jumia_order_private.work_window x WHERE x.id=w);
  ASSERT pg_temp.oauth_readback_import(inputs->0) IS NOT DISTINCT FROM ng;
  altered:=jsonb_set(jsonb_set(jsonb_set(inputs->0,'{items,0,name}','"changed"'),
    '{items,0,item_description}','"changed"'),'{cacheFrame,items,0,product,name}','"changed"');
  ASSERT pg_temp.oauth_readback_import(altered) IS NULL;

  BEGIN
    INSERT INTO jumia_order_private.work_import(window_id,order_id,input_digest,canonical_id,canonical_xmin,item_count,item_versions,recorded_xid)
      SELECT window_id,'oauth-effect-ke',input_digest,gen_random_uuid(),canonical_xmin,item_count,item_versions,recorded_xid
      FROM jumia_order_private.work_import WHERE window_id=w AND order_id='oauth-effect-ng';
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  other:=pg_temp.oauth_readback_import(inputs->1);
  ASSERT other->>'canonicalId' IS NOT NULL;
  BEGIN
    INSERT INTO jumia_order_private.notification_receipt(environment,merchant_id,shop_id,marketplace_key,order_id,
      baci_order_id,attempt_id,attempted_at,attempt_lease_id,attempt_expires_at)
      VALUES(request#>>'{scope,environment}',(request#>>'{scope,merchantId}')::uuid,request#>>'{scope,shopId}',
        'jumia-ng','oauth-effect-ng',gen_random_uuid(),gen_random_uuid(),clock_timestamp(),gen_random_uuid(),
        clock_timestamp()+interval '1 second');
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  attempt:=(jumia_order_private.claim_native_oauth_order_notification(
    l,'oauth-effect-ng',(ng->>'canonicalId')::uuid)->>'attemptId')::uuid;
  ASSERT attempt IS NOT NULL;
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NOT DISTINCT FROM expected;
  ASSERT jumia_order_private.claim_native_oauth_order_notification(l,'oauth-effect-ng',(ng->>'canonicalId')::uuid) IS NULL;
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(
    l,'oauth-effect-ng',(ng->>'canonicalId')::uuid,attempt)='{"status":"delivered"}'::jsonb;
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NOT DISTINCT FROM expected;
  ASSERT jumia_order_private.claim_native_oauth_order_notification(
    l,'oauth-effect-ng',(ng->>'canonicalId')::uuid)='{"status":"delivered"}'::jsonb;
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt)=1;

  FOREACH altered IN ARRAY ARRAY[
    request||'{"extra":0}'::jsonb,
    jsonb_set(request,'{scope,oauthAuthority,orderCountries}','["NG","KE"]'),
    jsonb_set(request,'{scope,oauthAuthority,familyId}',to_jsonb(gen_random_uuid())),
    request||jsonb_build_object('leaseId',gen_random_uuid()),
    request||'{"updatedBefore":"2004-01-01T12:40:00.000Z"}'::jsonb,
    jsonb_set(request,'{members}',jsonb_build_array(request->'members'->0)),
    jsonb_set(request,'{members}',jsonb_build_array(request->'members'->0,request->'members'->0)),
    jsonb_set(request,'{members,0,countryCode}','"NG"'),
    jsonb_set(request,'{members,0,countryCode}','"GH"'),
    jsonb_set(request,'{members,0,totalItems}','2.0'),
    jsonb_set(request,'{members,0,updatedAt}','"2004-01-01T12:40:00.0000001Z"'),
    jsonb_set(request,'{members,0,orderId}','"unknown"'),
    jsonb_set(request,'{members,0,listingFingerprint}',to_jsonb('v1:sha256:'||repeat('a',64))),
    jsonb_set(request,'{members,0}',(request->'members'->0)||'{"status":"completed"}'::jsonb)
  ] LOOP
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(altered) IS NULL,
      'malformed or crossed receipt was recoverable';
  END LOOP;
  ASSERT original=(SELECT jsonb_build_array(to_jsonb(x),x.xmin::text,x.ctid::text)
    FROM jumia_order_private.work_window x WHERE x.id=w);
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NOT DISTINCT FROM expected;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.read_back_native_oauth_order_manifest(jsonb)','EXECUTE');
  END LOOP;

  BEGIN
    UPDATE jumia_order_private.work_window SET verified_lease_id=NULL WHERE id=w;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  BEGIN
    UPDATE jumia_order_private.work_window SET verified_lease_id=NULL,superseded_by=gen_random_uuid() WHERE id=w;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  BEGIN
    UPDATE public.marketplace_integrations SET sync_config=sync_config WHERE id=(request#>>'{scope,integrationId}')::uuid;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  BEGIN
    UPDATE public.order_items SET name=name WHERE order_id=(ng->>'canonicalId')::uuid;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  BEGIN
    INSERT INTO jumia_order_private.native_oauth_notification_attempt(environment,merchant_id,shop_id,order_id,
      integration_id,family_id,window_id,lease_id,country_code,canonical_id,cache_id,attempt_id,attempted_at,attempt_expires_at)
      SELECT environment,merchant_id,shop_id,'orphan',integration_id,family_id,window_id,lease_id,
        country_code,canonical_id,cache_id,gen_random_uuid(),attempted_at,attempt_expires_at
      FROM jumia_order_private.native_oauth_notification_attempt WHERE attempt_id=attempt;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;

END $readback$;
ROLLBACK TO exact_readback;
DO $expired$
DECLARE request jsonb:=pg_temp.oauth_readback_seed(450)->'request';
BEGIN
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request)->>'status'='ready';
  PERFORM pg_sleep_until(expires_at) FROM jumia_order_private.lease WHERE id=(request->>'leaseId')::uuid;
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
END $expired$;
ROLLBACK;
\endif
