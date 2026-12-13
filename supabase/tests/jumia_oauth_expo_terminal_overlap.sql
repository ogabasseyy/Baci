-- Synthetic Expo rejection; real OAuth enrollment, import, finish and carry.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql
\ir jumia_order_expo_receipts_fixture.inc.sql

CREATE FUNCTION pg_temp.expo_oauth_import(f jsonb) RETURNS uuid LANGUAGE sql AS $$
  SELECT (jumia_order_private.import_native_oauth_order_member_with_cache((f->>'leaseId')::uuid,
    f->>'orderId',f->>'listingFingerprint',f->'projection',f->'items',f->'cacheFrame',f->'effectScope')->>'canonicalId')::uuid
$$;

CREATE FUNCTION pg_temp.expo_oauth_member(f jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('orderId',f->'orderId','updatedAt',f#>'{projection,updated_at}',
    'listingFingerprint',f->'listingFingerprint','totalItems',f#>'{projection,expected_item_count}',
    'countryCode',f#>'{effectScope,countryCode}')
$$;

CREATE FUNCTION pg_temp.expo_oauth_carry(l uuid,f jsonb) RETURNS boolean LANGUAGE sql AS $$
  SELECT jumia_order_private.record_native_oauth_order_carried_completion(l,f->>'orderId',
    f->>'listingFingerprint',f->'projection',f->'items',f->'cacheFrame',f->'effectScope')
$$;

CREATE FUNCTION pg_temp.expo_oauth_successor(p_origin uuid,p_upper timestamptz,p_members jsonb,p_ttl bigint DEFAULT 10000)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c jumia_order_private.native_checkpoint; s jsonb;
BEGIN
  SELECT * INTO STRICT c FROM jumia_order_private.native_checkpoint WHERE completed_lease_id=p_origin;
  s:=jumia_order_private.open_native_oauth_order_selection(c.integration_id,
    pg_temp.native_effect_observation(c.scope,p_ttl),p_upper);
  ASSERT s IS NOT NULL,'successor must be freshly authorized and selected';
  RETURN jsonb_build_object('leaseId',s->'leaseId','credentialVersion',s->'credentialVersion',
    'scope',jsonb_build_object('merchantId',s#>'{row,merchant_id}','integrationId',c.integration_id,
      'shopId',s#>'{row,shop_id}','environment',s->'environment','marketplaceKey','oauth',
      'countryCode',NULL,'authorizationId',NULL,'oauthAuthority',s->'oauthAuthority'),
    'priorCursor',s->'priorCursor','updatedAfter',s->'updatedAfter','updatedBefore',s->'checkpoint','members',p_members);
END $$;

CREATE FUNCTION pg_temp.expo_oauth_terminal(f jsonb,p_canonical uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE l jumia_order_private.lease; permit jsonb; registration uuid:=gen_random_uuid();
  frame jsonb; token text:='ExpoPushToken['||registration||']'; aid uuid;
BEGIN
  SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=(f->>'leaseId')::uuid;
  permit:=jumia_order_private.claim_native_oauth_order_notification(l.id,f->>'orderId',p_canonical);
  aid:=(permit->>'attemptId')::uuid;
  ASSERT permit->>'status'='claimed' AND aid IS NOT NULL;
  INSERT INTO public.push_tokens(id,merchant_id,token,app_type,is_active,platform)
    VALUES(registration,l.merchant_id,token,'admin',true,'ios');
  frame:=jsonb_build_object('claim',jsonb_build_object('leaseId',l.id,'jumiaOrderId',f->'orderId',
    'canonicalId',p_canonical,'environment',l.environment,'merchantId',l.merchant_id,'shopId',l.shop_id,
    'marketplaceKey','oauth','attemptId',aid,'expiresAt',permit->'expiresAt'),
    'nonce',gen_random_uuid(),'payloadSha256',repeat('a',64),
    'recipients',jsonb_build_array(jsonb_build_object('id',registration,'tokenSha256',encode(sha256(convert_to(token,'UTF8')),'hex'))));
  ASSERT jumia_order_private.order_expo_terminal('bind',frame)->>'status'='bound';
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l.id,l.upper_cursor),
    'a bound but unsettled provider attempt cannot advance';
  ASSERT jumia_order_private.order_expo_terminal('settle',frame||jsonb_build_object(
    'rejectedRegistrationIds',jsonb_build_array(registration)))->>'status'='no-reachable-devices';
  RETURN aid;
END $$;

CREATE FUNCTION pg_temp.expo_oauth_commit_seed() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE f jsonb:=pg_temp.native_oauth_effect_seed(10000,1)->0;
  origin uuid:=(f->>'leaseId')::uuid; canonical uuid:=pg_temp.expo_oauth_import(f); request jsonb;
BEGIN
  PERFORM pg_temp.expo_oauth_terminal(f,canonical);
  ASSERT jumia_order_private.finish_native_oauth_order_window(origin,'2004-01-01T12:40:00Z');
  request:=pg_temp.expo_oauth_successor(origin,'2004-01-01T12:42:00Z',
    jsonb_build_array(pg_temp.expo_oauth_member(f)),2500);
  ASSERT jumia_order_private.attest_native_oauth_order_window(request)#>>'{members,0,status}'='completed',
    'an exact persisted no-device proof must classify as completed in a fresh overlap';
  RETURN jsonb_build_object('request',request,'sample',f,'canonical',canonical);
END $$;

\if :{?expo_commit_setup}
SELECT pg_temp.expo_oauth_commit_seed();
COMMIT;
\else
SAVEPOINT drift_fixture;
DO $drift$
DECLARE seed jsonb:=pg_temp.expo_oauth_commit_seed(); req jsonb:=seed->'request'; f jsonb:=seed->'sample';
BEGIN
  UPDATE public.orders SET customer_name=customer_name||' drift' WHERE id=(seed->>'canonical')::uuid;
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(req) IS NULL,
    'a changed historical canonical row cannot be used to skip fresh work';
  ASSERT NOT pg_temp.expo_oauth_carry((req->>'leaseId')::uuid,f);
END $drift$;
ROLLBACK TO drift_fixture;

SAVEPOINT ticket_fixture;
DO $tickets$
DECLARE f jsonb:=pg_temp.native_oauth_effect_seed(10000,1)->0; origin uuid:=(f->>'leaseId')::uuid;
  canonical uuid:=pg_temp.expo_oauth_import(f); ord text:=f->>'orderId'; req jsonb; successor uuid;
  scope jsonb:=jsonb_build_object('leaseId',origin,'jumiaOrderId',ord,'canonicalId',canonical);
  permit jsonb:=jumia_order_private.claim_native_oauth_order_notification(origin,ord,canonical);
  evidence jsonb:=pg_temp.expo_pending(scope,permit);
BEGIN
  ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NOT DISTINCT FROM
    (evidence-'outcomes'||jsonb_build_object('status','pending','expiresAt',permit->'expiresAt'));
  PERFORM jumia_order_private.order_expo_terminal('confirm',evidence);
  ASSERT jumia_order_private.claim_native_oauth_order_notification(origin,ord,canonical)='{"status":"delivered"}';
  ASSERT jumia_order_private.finish_native_oauth_order_window(origin,'2004-01-01T12:40:00Z');
  req:=pg_temp.expo_oauth_successor(origin,'2004-01-01T12:42:00Z',jsonb_build_array(pg_temp.expo_oauth_member(f)));
  successor:=(req->>'leaseId')::uuid;
  BEGIN
    ALTER TABLE jumia_order_private.expo_notification_receipts DISABLE TRIGGER keep_expo_receipts;
    UPDATE jumia_order_private.expo_notification_receipts SET outcomes='["DeviceNotRegistered"]'
      WHERE attempt_id=(permit->>'attemptId')::uuid;
    ASSERT FOUND;
    ASSERT jumia_order_private.attest_native_oauth_order_window(req) IS NULL,'contradictory receipt carried delivery';
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  ASSERT jumia_order_private.attest_native_oauth_order_window(req)#>>'{members,0,status}'='completed';
  ASSERT pg_temp.expo_oauth_carry(successor,f),'confirmed Expo receipt did not carry as genuine delivery';
  ASSERT jumia_order_private.finish_native_oauth_order_window(successor,'2004-01-01T12:42:00Z');
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_attempt WHERE lease_id=successor);
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry WHERE lease_id=successor
    AND attempt_id=(permit->>'attemptId')::uuid);
END $tickets$;
ROLLBACK TO ticket_fixture;

DO $expired$
DECLARE f jsonb:=pg_temp.native_oauth_effect_seed(1200,1)->0; origin uuid:=(f->>'leaseId')::uuid;
  canonical uuid:=pg_temp.expo_oauth_import(f); ord text:=f->>'orderId';
  scope jsonb:=jsonb_build_object('leaseId',origin,'jumiaOrderId',ord,'canonicalId',canonical);
  permit jsonb:=jumia_order_private.claim_native_oauth_order_notification(origin,ord,canonical);
  evidence jsonb:=pg_temp.expo_pending(scope,permit);
BEGIN
  ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NOT NULL;
  PERFORM pg_sleep_until((SELECT expires_at FROM jumia_order_private.lease WHERE id=origin));
  ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NULL;
  ASSERT jumia_order_private.order_expo_terminal('confirm',evidence) IS NULL,'expired evidence confirmed delivery';
  ASSERT jumia_order_private.claim_native_oauth_order_notification(origin,ord,canonical) IS NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.expo_notification_receipts WHERE attempt_id=(permit->>'attemptId')::uuid);
END $expired$;
ROLLBACK TO ticket_fixture;

DO $exact$
DECLARE seeded jsonb:=pg_temp.native_oauth_effect_seed(); neg jsonb:=seeded->0; delivered jsonb:=seeded->1;
  origin uuid:=(neg->>'leaseId')::uuid; negative_id uuid; delivered_id uuid; new_id uuid; aid uuid; permit jsonb;
  fresh jsonb; request jsonb; expected jsonb; successor uuid; subsequent uuid; snapshot jsonb; upper_at timestamptz;
  fresh_key constant text:='oauth-expo-overlap-fresh';
BEGIN
  negative_id:=pg_temp.expo_oauth_import(neg); delivered_id:=pg_temp.expo_oauth_import(delivered);
  ASSERT negative_id IS NOT NULL AND delivered_id IS NOT NULL;
  aid:=pg_temp.expo_oauth_terminal(neg,negative_id);
  permit:=jumia_order_private.claim_native_oauth_order_notification(origin,delivered->>'orderId',delivered_id);
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(origin,delivered->>'orderId',delivered_id,
    (permit->>'attemptId')::uuid)='{"status":"delivered"}'::jsonb;
  ASSERT jumia_order_private.finish_native_oauth_order_window(origin,'2004-01-01T12:40:00Z');

  fresh:=delivered||jsonb_build_object('orderId',fresh_key,'listingFingerprint','v1:sha256:'||repeat('c',64),
    'projection',(delivered->'projection')||jsonb_build_object('order_number','JUMIA-EXPO-FRESH-'||origin,
      'jumia_order_number','fresh-expo-fixture','created_at','2004-01-01T12:41:00Z','updated_at','2004-01-01T12:41:00Z'),
    'cacheFrame',(delivered->'cacheFrame')||jsonb_build_object('jumia_order_number','fresh-expo-fixture',
      'created_at_jumia','2004-01-01T12:41:00Z'));
  upper_at:='2004-01-01T12:42:00Z';
  request:=pg_temp.expo_oauth_successor(origin,upper_at,jsonb_build_array(pg_temp.expo_oauth_member(neg),
    pg_temp.expo_oauth_member(delivered),pg_temp.expo_oauth_member(fresh)));
  successor:=(request->>'leaseId')::uuid;
  expected:=request||jsonb_build_object('status','ready','members',jsonb_build_array(
    request#>'{members,0}'||'{"status":"completed"}',request#>'{members,1}'||'{"status":"completed"}',
    request#>'{members,2}'||'{"status":"pending"}'));
  ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NOT DISTINCT FROM expected,
    'the exact typed negative origin and genuine delivery must both route to carry, not block the next overlap';
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request)=expected;
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(successor,upper_at);
  ASSERT jumia_order_private.claim_native_oauth_order_notification(successor,neg->>'orderId',negative_id) IS NULL;
  ASSERT NOT pg_temp.expo_oauth_carry(successor,jsonb_set(neg,'{items,0,name}','"wrong fresh item"'));
  ASSERT NOT pg_temp.expo_oauth_carry(successor,jsonb_set(neg,'{effectScope,shopId}',to_jsonb(gen_random_uuid())));
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(jsonb_set(request,'{scope,merchantId}',
    to_jsonb(gen_random_uuid()))) IS NULL;
  SELECT jsonb_build_array(to_jsonb(o),o.ctid::text,to_jsonb(j),j.ctid::text) INTO STRICT snapshot
    FROM public.orders o JOIN public.jumia_orders j ON j.baci_order_id=o.id WHERE o.id=negative_id;
  ASSERT pg_temp.expo_oauth_carry(successor,neg);
  ASSERT pg_temp.expo_oauth_carry(successor,neg),'same exact sample must recover the existing carry acknowledgment';
  ASSERT pg_temp.expo_oauth_carry(successor,delivered);
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(successor,upper_at);
  new_id:=pg_temp.expo_oauth_import(fresh||jsonb_build_object('leaseId',successor));
  permit:=jumia_order_private.claim_native_oauth_order_notification(successor,fresh_key,new_id);
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(successor,fresh_key,new_id,
    (permit->>'attemptId')::uuid)='{"status":"delivered"}'::jsonb;
  BEGIN
    INSERT INTO jumia_order_private.native_oauth_order_expo_carry
      SELECT k.window_id,k.order_id,k.lease_id,k.origin_window_id,k.origin_lease_id,k.canonical_id,
        k.cache_id,aid,k.country_code,k.member_stamp,k.input_sha256,k.carried_at
      FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=successor;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    ASSERT NOT pg_temp.expo_oauth_carry(successor,delivered);
    ASSERT NOT jumia_order_private.finish_native_oauth_order_window(successor,upper_at),
      'opposing proof types were counted as valid completion';
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  ASSERT jumia_order_private.finish_native_oauth_order_window(successor,upper_at);
  ASSERT jumia_order_private.finish_native_oauth_order_window(successor,upper_at),'lost finish acknowledgment must be read-only';
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.native_oauth_notification_attempt WHERE lease_id=successor);
  ASSERT snapshot=(SELECT jsonb_build_array(to_jsonb(o),o.ctid::text,to_jsonb(j),j.ctid::text)
    FROM public.orders o JOIN public.jumia_orders j ON j.baci_order_id=o.id WHERE o.id=negative_id);

  upper_at:='2004-01-01T12:43:00Z';
  request:=pg_temp.expo_oauth_successor(successor,upper_at,jsonb_build_array(pg_temp.expo_oauth_member(neg),
    pg_temp.expo_oauth_member(delivered)));
  subsequent:=(request->>'leaseId')::uuid;
  BEGIN
    -- Simulate corrupt stored evidence, not an extra member conflict. The
    -- rolled-back fixture change does not weaken the production guard.
    ALTER TABLE jumia_order_private.native_oauth_order_terminal_carry
      DISABLE TRIGGER jumia_guard_native_oauth_order_terminal_carry;
    UPDATE jumia_order_private.native_oauth_order_terminal_carry SET evidence_sha256=sha256('wrong mixed digest'::bytea)
      WHERE lease_id=successor;
    ASSERT FOUND;
    ASSERT jumia_order_private.attest_native_oauth_order_window(jsonb_set(request,'{members}',
      jsonb_build_array(pg_temp.expo_oauth_member(fresh)))) IS NULL,
      'a mixed predecessor with corrupt supplemental evidence cannot carry an unaffected direct delivery';
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  BEGIN
    UPDATE jumia_order_private.work_window SET finished_at=finished_at+interval '1 millisecond'
      WHERE active_lease_id=origin;
    ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,
      'historical window must still match its immutable terminal';
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  BEGIN
    INSERT INTO jumia_order_private.native_oauth_order_expo_carry
      SELECT k.window_id,k.order_id,k.lease_id,k.origin_window_id,k.origin_lease_id,k.canonical_id,
        k.cache_id,aid,k.country_code,k.member_stamp,k.input_sha256,k.carried_at
      FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=successor;
    ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,
      'changed negative predecessor rows must not match its supplemental terminal';
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  ASSERT jumia_order_private.attest_native_oauth_order_window(request)#>>'{members,0,status}'='completed';
  ASSERT pg_temp.expo_oauth_carry(subsequent,neg);
  ASSERT pg_temp.expo_oauth_carry(subsequent,delivered);
  ASSERT jumia_order_private.finish_native_oauth_order_window(subsequent,upper_at);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_attempt WHERE lease_id=subsequent);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_delivery WHERE attempt_id=aid);
  ASSERT (SELECT NOT notification_sent FROM public.jumia_orders WHERE baci_order_id=negative_id);

  -- The requested order is absent in the latest generation, but traversal
  -- still depends on that generation's authenticated checkpoint and receipt.
  request:=pg_temp.expo_oauth_successor(subsequent,'2004-01-01T12:44:00Z',jsonb_build_array(pg_temp.expo_oauth_member(fresh)));
  BEGIN
    ALTER TABLE jumia_order_private.native_oauth_order_terminal_carry
      DISABLE TRIGGER jumia_guard_native_oauth_order_terminal_carry;
    UPDATE jumia_order_private.native_oauth_order_terminal_carry SET evidence_sha256=sha256('wrong skipped digest'::bytea)
      WHERE lease_id=subsequent;
    ASSERT FOUND;
    ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,
      'a traversed predecessor cannot skip corrupt supplemental evidence even without the requested order';
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  ASSERT jumia_order_private.attest_native_oauth_order_window(request)#>>'{members,0,status}'='completed';
  ASSERT pg_temp.expo_oauth_carry((request->>'leaseId')::uuid,fresh);
  ASSERT jumia_order_private.finish_native_oauth_order_window((request->>'leaseId')::uuid,'2004-01-01T12:44:00Z');
END $exact$;

DO $acl$
DECLARE actor text;
BEGIN
  FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_table_privilege(actor,'jumia_order_private.native_oauth_order_expo_carry','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(actor,'jumia_order_private.native_oauth_order_carry_proofs','SELECT');
    ASSERT NOT has_function_privilege(actor,'jumia_order_private.find_native_oauth_order_carry_proof_origin(uuid,text)','EXECUTE');
    ASSERT NOT has_function_privilege(actor,'jumia_order_private.lock_native_oauth_order_carry_proof(uuid,text)','EXECUTE');
  END LOOP;
END $acl$;
ROLLBACK;
\endif
