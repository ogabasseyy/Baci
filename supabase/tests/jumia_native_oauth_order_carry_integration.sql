-- Synthetic rollover through the existing provider-free native commands.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql

CREATE FUNCTION pg_temp.rollover_deliver(f jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE l uuid:=(f->>'leaseId')::uuid; o text:=f->>'orderId'; effect jsonb; claim jsonb; canonical uuid;
BEGIN
  effect:=jumia_order_private.import_native_oauth_order_member_with_cache(l,o,
    f->>'listingFingerprint',f->'projection',f->'items',f->'cacheFrame',f->'effectScope');
  canonical:=(effect->>'canonicalId')::uuid;
  ASSERT canonical IS NOT NULL AND effect->>'jumiaOrderId'=o,'exact new fixture order did not import';
  claim:=jumia_order_private.claim_native_oauth_order_notification(l,o,canonical);
  ASSERT claim->>'status'='claimed','new fixture order did not get its one attempt';
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(l,o,canonical,(claim->>'attemptId')::uuid)
    IS NOT DISTINCT FROM '{"status":"delivered"}'::jsonb;
  RETURN canonical;
END $$;

CREATE FUNCTION pg_temp.rollover_request(p_origin uuid,p_upper timestamptz,p_members jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c jumia_order_private.native_checkpoint; receipt jsonb;
BEGIN
  SELECT x.* INTO STRICT c FROM jumia_order_private.native_checkpoint x WHERE x.completed_lease_id=p_origin;
  receipt:=jumia_order_private.open_native_oauth_order_selection(c.integration_id,
    pg_temp.native_effect_observation(c.scope,10000),p_upper);
  ASSERT receipt IS NOT NULL,'fresh successor selection unavailable';
  RETURN jsonb_build_object('leaseId',receipt->'leaseId','credentialVersion',receipt->'credentialVersion',
    'scope',jsonb_build_object('merchantId',receipt#>'{row,merchant_id}','integrationId',receipt#>'{row,id}',
      'shopId',receipt#>'{row,shop_id}','environment',receipt->'environment','marketplaceKey','oauth',
      'countryCode',NULL,'authorizationId',NULL,'oauthAuthority',receipt->'oauthAuthority'),
    'priorCursor',receipt->'priorCursor','updatedAfter',receipt->'updatedAfter',
    'updatedBefore',receipt->'checkpoint','members',p_members);
END $$;

CREATE FUNCTION pg_temp.rollover_member(f jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('orderId',f->'orderId','updatedAt',f#>'{projection,updated_at}',
    'listingFingerprint',f->'listingFingerprint','totalItems',f#>'{projection,expected_item_count}',
    'countryCode',f#>'{effectScope,countryCode}')
$$;

CREATE FUNCTION pg_temp.rollover_seed(p_legacy boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE inputs jsonb:=pg_temp.native_oauth_effect_seed(); prior uuid:=(inputs#>>'{0,leaseId}')::uuid;
  carried jsonb:=inputs->0; fresh jsonb:=inputs->1; between_request jsonb; request jsonb;
  intermediate uuid; retained uuid; merchant uuid; original_snapshot jsonb;
  seen constant text:='2004-01-01T12:44:00Z'; new_id constant text:='oauth-rollover-ke-new';
BEGIN
  retained:=pg_temp.rollover_deliver(carried);
  PERFORM pg_temp.rollover_deliver(fresh);
  ASSERT jumia_order_private.finish_native_oauth_order_window(prior,'2004-01-01T12:40:00Z');
  ASSERT jumia_order_private.finish_native_oauth_order_window(prior,'2004-01-01T12:40:00Z');
  IF to_regclass('jumia_order_private.native_oauth_order_terminal_carry') IS NOT NULL THEN
    BEGIN
      INSERT INTO jumia_order_private.native_oauth_order_terminal_carry(lease_id,evidence_sha256)
        VALUES(prior,sha256('unexplained synthetic carry evidence'::bytea));
      ASSERT NOT jumia_order_private.finish_native_oauth_order_window(prior,'2004-01-01T12:40:00Z'),
        'a direct-only v1 terminal must not acknowledge an unexplained carry digest';
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
  END IF;
  between_request:=pg_temp.rollover_request(prior,'2004-01-01T12:42:00Z','[]');
  intermediate:=(between_request->>'leaseId')::uuid;
  ASSERT jumia_order_private.attest_native_oauth_order_window(between_request)->>'status'='ready';
  ASSERT jumia_order_private.finish_native_oauth_order_window(intermediate,'2004-01-01T12:42:00Z');
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(prior,'2004-01-01T12:40:00Z');

  fresh:=fresh||jsonb_build_object('orderId',new_id,'listingFingerprint','v1:sha256:'||repeat('c',64),
    'projection',(fresh->'projection')||jsonb_build_object('order_number','JUMIA-FIXTURE-NEW-'||intermediate,
      'jumia_order_number','fixture-new-number','jumia_status','pending','created_at',seen,'updated_at',seen),
    'cacheFrame',(fresh->'cacheFrame')||jsonb_build_object('jumia_order_number','fixture-new-number','created_at_jumia',seen));
  request:=pg_temp.rollover_request(intermediate,'2004-01-01T12:45:00Z',
    jsonb_build_array(pg_temp.rollover_member(fresh),pg_temp.rollover_member(carried)));
  merchant:=(request#>>'{scope,merchantId}')::uuid;
  IF p_legacy THEN
    -- An unrelated historical SA receipt never becomes known OAuth work,
    -- even when it has a PostgreSQL-equivalent shop spelling.
    INSERT INTO jumia_order_private.notification_receipt(environment,merchant_id,shop_id,marketplace_key,order_id,
      baci_order_id,attempt_id,attempted_at,delivered_at,attempt_lease_id,attempt_expires_at)
      VALUES(request#>>'{scope,environment}',merchant,replace(request#>>'{scope,shopId}','-',''),'jumia-ng',new_id,
        gen_random_uuid(),gen_random_uuid(),clock_timestamp()-interval '1 second',clock_timestamp(),gen_random_uuid(),
        clock_timestamp()+interval '1 second');
  END IF;
  RETURN jsonb_build_object('request',request,'priorLease',prior,'intermediate',intermediate,'canonical',retained,
    'fresh',fresh||jsonb_build_object('leaseId',request->'leaseId'),
    'carried',carried||jsonb_build_object('leaseId',request->'leaseId'));
END $$;

CREATE FUNCTION pg_temp.rollover_record(f jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  RETURN jumia_order_private.record_native_oauth_order_carried_completion((f->>'leaseId')::uuid,f->>'orderId',
    f->>'listingFingerprint',f->'projection',f->'items',f->'cacheFrame',f->'effectScope');
END
$$;

CREATE FUNCTION pg_temp.rollover_member_statuses(seed jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT (seed->'request')||jsonb_build_object('status','ready','members',jsonb_build_array(
    seed#>'{request,members,0}'||'{"status":"pending"}'::jsonb,
    seed#>'{request,members,1}'||'{"status":"completed"}'::jsonb))
$$;

\if :{?rollover_session_setup}
SELECT pg_temp.rollover_seed();
COMMIT;
\elif :{?rollover_session_effect}
SELECT pg_temp.rollover_deliver(:'fresh'::jsonb);
COMMIT;
\else
SAVEPOINT rollover_exact;
DO $exact$
DECLARE
  seed jsonb:=pg_temp.rollover_seed(); request jsonb:=seed->'request'; expected jsonb:=pg_temp.rollover_member_statuses(seed);
  carried jsonb:=seed->'carried'; fresh jsonb:=seed->'fresh'; l uuid:=(request->>'leaseId')::uuid;
  canonical uuid:=(seed->>'canonical')::uuid; original_order text:=carried->>'orderId'; new_order text:=fresh->>'orderId';
  before_rows jsonb; original_cache jsonb; member_list jsonb; next_request jsonb; next_lease uuid; role_name text;
BEGIN
  ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NOT DISTINCT FROM expected,
    'the native mixed rollover did not certify the historical member and distinct fresh member in request order';
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NOT DISTINCT FROM expected;
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:00Z');
  BEGIN
    UPDATE jumia_order_private.work_window SET finished_at=finished_at+interval '1 millisecond'
      WHERE active_lease_id=(seed->>'priorLease')::uuid;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL,
      'a known historical attempt with lost terminal evidence must not fall back to pending';
    ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;

  -- The fresh member takes the only new permit. The old delivery stays
  -- untouched, and a completed hint without a current sample cannot finish.
  PERFORM pg_temp.rollover_deliver(fresh);
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt a WHERE a.lease_id=l)=1;
  ASSERT jumia_order_private.claim_native_oauth_order_notification(l,original_order,canonical) IS NULL;
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:00Z');
  ASSERT NOT pg_temp.rollover_record(jsonb_set(carried,'{items,0,name}','"synthetic drift"'));
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:00Z');
  SELECT jsonb_build_array(to_jsonb(o),o.ctid::text,to_jsonb(j),j.ctid::text) INTO STRICT original_cache
    FROM public.orders o JOIN public.jumia_orders j ON j.baci_order_id=o.id WHERE o.id=canonical;
  ASSERT pg_temp.rollover_record(carried);
  ASSERT pg_temp.rollover_record(carried);
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_order_carry a WHERE a.window_id=l)=1;
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_order_effect a WHERE a.window_id=l AND a.order_id=new_order)=1;
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_order_effect a WHERE a.window_id=l)=1;
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt a WHERE a.lease_id=l)=1;
  BEGIN
    -- An unexplained old frame is not a third way to satisfy current finish.
    INSERT INTO jumia_order_private.work_cache_frame(window_id,order_id,cache_id,tuple_stamp,frame_digest,stored_digest)
      SELECT e.window_id,e.order_id,e.cache_id,'synthetic legacy witness',e.cache_sha256,e.cache_sha256
      FROM jumia_order_private.native_oauth_order_effect e WHERE e.window_id=l AND e.order_id=new_order;
    ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
    ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:00Z');
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;
  SELECT jsonb_build_array(w.ctid::text,w.xmin::text,to_jsonb(w)) INTO STRICT before_rows
    FROM jumia_order_private.work_window w WHERE w.id=l;
  member_list:=jsonb_build_array(request#>'{members,1}',request#>'{members,0}');
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NOT DISTINCT FROM expected;
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(jsonb_set(request,'{members}',member_list))
    IS NOT DISTINCT FROM jsonb_set(expected,'{members}',jsonb_build_array(expected#>'{members,1}',expected#>'{members,0}'));
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(jsonb_set(request,'{members,1,countryCode}','"KE"')) IS NULL;
  ASSERT before_rows=(SELECT jsonb_build_array(w.ctid::text,w.xmin::text,to_jsonb(w))
    FROM jumia_order_private.work_window w WHERE w.id=l);
  ASSERT original_cache=(SELECT jsonb_build_array(to_jsonb(o),o.ctid::text,to_jsonb(j),j.ctid::text)
    FROM public.orders o JOIN public.jumia_orders j ON j.baci_order_id=o.id WHERE o.id=canonical);

  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:01Z');
  ASSERT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:00Z'),
    'a genuine mixed current carry and new delivery could not finish';
  ASSERT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:00Z');
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window((seed->>'intermediate')::uuid,'2004-01-01T12:42:00Z');
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
  ASSERT (SELECT completed_lease_id=l AND completed_cursor='2004-01-01T12:45:00Z'::timestamptz
    FROM jumia_order_private.native_checkpoint WHERE integration_id=(request#>>'{scope,integrationId}')::uuid);
  -- A later window must still certify the original attempt through the
  -- mixed predecessor; the supplementary digest must not replace v1.
  next_request:=pg_temp.rollover_request(l,'2004-01-01T12:46:00Z',jsonb_build_array(pg_temp.rollover_member(carried)));
  next_lease:=(next_request->>'leaseId')::uuid;
  ASSERT jumia_order_private.attest_native_oauth_order_window(next_request)#>>'{members,0,status}'='completed';
  ASSERT pg_temp.rollover_record(carried||jsonb_build_object('leaseId',next_lease));
  ASSERT jumia_order_private.finish_native_oauth_order_window(next_lease,'2004-01-01T12:46:00Z');
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_attempt a WHERE a.lease_id=next_lease);
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.persist_native_oauth_order_manifest_v1(jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.attest_native_oauth_order_window(jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.read_back_native_oauth_order_manifest(jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.finish_native_oauth_order_window(uuid,timestamptz)','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.native_oauth_order_terminal_carry','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
END $exact$;
ROLLBACK TO rollover_exact;

DO $physical$
DECLARE
  seed jsonb; request jsonb; l uuid; original uuid; layer text; retained boolean; result jsonb; cache_id uuid;
BEGIN
  FOREACH retained IN ARRAY ARRAY[true,false] LOOP
    FOREACH layer IN ARRAY ARRAY['canonical','cache','items'] LOOP
      BEGIN
        seed:=pg_temp.rollover_seed(); request:=seed->'request'; l:=(request->>'leaseId')::uuid;
        original:=(seed->>'canonical')::uuid;
        SELECT e.cache_id INTO STRICT cache_id FROM jumia_order_private.native_oauth_order_effect e WHERE e.canonical_id=original;
        IF retained THEN
          ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NOT DISTINCT FROM pg_temp.rollover_member_statuses(seed);
        END IF;
        CASE layer
          WHEN 'canonical' THEN UPDATE public.orders SET customer_name=customer_name||' drift' WHERE id=original;
          WHEN 'cache' THEN UPDATE public.jumia_orders SET status='changed-local-cache' WHERE id=cache_id;
          WHEN 'items' THEN UPDATE public.order_items SET name=name||' drift' WHERE order_id=original;
        END CASE;
        IF retained THEN
          result:=jumia_order_private.read_back_native_oauth_order_manifest(request);
        ELSE
          result:=jumia_order_private.attest_native_oauth_order_window(request);
        END IF;
        ASSERT result IS NULL,format('old %s drift survived %s classification',layer,CASE WHEN retained THEN 'retained' ELSE 'first' END);
        ASSERT (SELECT count(*) FROM jumia_order_private.work_member WHERE window_id=l)=CASE WHEN retained THEN 2 ELSE 0 END;
        ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry WHERE window_id=l);
        RAISE SQLSTATE 'PT001';
      EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
      END;
    END LOOP;
  END LOOP;
END $physical$;

DO $legacy$
DECLARE seed jsonb:=pg_temp.rollover_seed(true); request jsonb:=seed->'request'; l uuid:=(request->>'leaseId')::uuid;
BEGIN
  ASSERT jumia_order_private.attest_native_oauth_order_window(request) IS NULL,
    'an unverified legacy origin was misclassified as clean or certified work';
  ASSERT jumia_order_private.read_back_native_oauth_order_manifest(request) IS NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=l);
  ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l,'2004-01-01T12:45:00Z');
END $legacy$;
SELECT 'ok - certified mixed rollover, exact pending/complete projection, no duplicate send and guarded terminal';
ROLLBACK;
\endif
