-- Synthetic native windows and exact selected-shop observations only.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;

CREATE FUNCTION pg_temp.subdivision_scope() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
BEGIN
  INSERT INTO public.merchants(id,plan_tier) VALUES(m,'pro');
  INSERT INTO public.jumia_authorizations(id,merchant_id,token_expires_at,rotation_version)
    VALUES(a,m,clock_timestamp()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_error)
    VALUES(i,m,'jumia',s,'market-ng','NG',true,'self_authorization',a,NULL,'unchanged');
  RETURN jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'authorizationId',a,
    'environment','staging','connectionType','self_authorization','grantRevision','1','countryCode','NG','marketplaceKey','market-ng');
END $$;
CREATE FUNCTION pg_temp.subdivision_observe(p_scope jsonb,p_ttl int DEFAULT 9000) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE proof jsonb:=jumia_operational_private.open_observation(p_scope);
  n bigint:=jumia_operational_private.now_ms(); id uuid:=(proof->>'leaseId')::uuid;
BEGIN
  ASSERT id IS NOT NULL, 'fixture could not open observation';
  ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',id,'scope',p_scope,
    'shopId',p_scope->'shopId','orderCountries','["NG"]'::jsonb,'stockMarketplace',NULL,
    'observedAt',n,'expiresAt',least((proof->>'expiresAt')::bigint,n+p_ttl))), 'fixture could not seal observation';
  RETURN id;
END $$;
CREATE FUNCTION pg_temp.subdivision_attest(p_scope jsonb,p_lease uuid,p_at timestamptz,p_count int,p_items int DEFAULT 1)
RETURNS jsonb LANGUAGE sql VOLATILE AS $$
  SELECT jumia_order_private.attest_work_window(jsonb_build_object('leaseId',l.id,'credentialVersion','1',
    'priorCursor',l.prior_cursor,'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'scope',p_scope-ARRAY['connectionType','grantRevision'],'members',coalesce((
      SELECT jsonb_agg(jsonb_build_object('orderId',(p_scope->>'integrationId')||'-test-'||n,'updatedAt',to_char(p_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'listingFingerprint','v1:sha256:'||repeat('a',64),'totalItems',p_items) ORDER BY n)
      FROM generate_series(1,p_count) s(n)), '[]'::jsonb)))
  FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id=p_lease;
$$;
CREATE FUNCTION pg_temp.subdivision_import(p_integration uuid,p_lease uuid,p_seen timestamptz,p_with_cache boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  seen text:=to_char(p_seen,'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  listing text:='v1:sha256:'||repeat('a',64);
  ord text:=p_integration::text||'-test-1';
  projection jsonb:=jsonb_build_object('order_number','JUMIA-'||p_integration,'customer_name','Fixture Buyer',
    'customer_email',p_integration||'@example.test','customer_phone','','shipping_status','pending','payment_status','unpaid',
    'total',1,'subtotal',1,'shipping_fee',0,'tax_amount',0,'discount_amount',0,'currency','NGN','original_currency','NGN',
    'original_total',1,'notes','Synthetic import',
    'shipping_address','{"address":"Road","address_line1":"Road","city":"Lagos","state":"Lagos","postal_code":"","country":"Nigeria"}'::jsonb,
    'created_at',seen,'updated_at',seen,'jumia_order_number','provider-number','jumia_status','pending','expected_item_count',1);
  items jsonb:='[{"name":"Item","price":1,"quantity":1,"line_id":1,"line_extension_amount":1,"product_id":null,"image_url":null,
    "item_description":"Item","sellers_item_id":"SKU","fulfillment_data":{"source_platform":"jumia",
      "jumia_order_item_id":"line-1","seller_sku":"SKU","status":"pending"}}]'::jsonb;
  frame jsonb:=jsonb_build_object('jumia_order_number','provider-number','status','pending','customer_name','Fixture Buyer',
    'customer_phone','','shipping_address','{"firstName":"Fixture","lastName":"Buyer","address":"Road","city":"Lagos",
      "postalCode":"","ward":"","region":"Lagos","countryName":"Nigeria"}'::jsonb,
    'items','[{"id":"line-1","product":{"name":"Item","sellerSku":"SKU","imageUrl":null},"status":"pending",
      "itemPrice":2,"paidPrice":1}]'::jsonb,'total_amount',1.005,'currency','NGN','created_at_jumia',seen);
  result jsonb;
BEGIN
  IF p_with_cache THEN
    result:=jumia_order_private.import_work_member_with_cache(p_lease,ord,listing,projection,items,frame);
  ELSE
    result:=jumia_order_private.import_work_member(p_lease,ord,listing,projection,items);
  END IF;
  RETURN (result->>'canonicalId')::uuid;
END $$;

\if :{?subdivision_prepare_contention}
WITH seed AS MATERIALIZED (SELECT pg_temp.subdivision_scope() scope,
  date_trunc('second',clock_timestamp())-interval '1 hour' floor_at),
enrolled AS MATERIALIZED (SELECT *, jumia_order_private.enroll_native_order_checkpoint(
  scope,pg_temp.subdivision_observe(scope),floor_at) ok FROM seed),
issued AS MATERIALIZED (SELECT *, jumia_order_private.open_native_order_window(
  (scope->>'integrationId')::uuid,pg_temp.subdivision_observe(scope),floor_at+interval '40 minutes') lease FROM enrolled WHERE ok),
held AS MATERIALIZED (SELECT *, pg_temp.subdivision_attest(scope,lease,floor_at+interval '30 minutes',79,128) result FROM issued)
SELECT lease,pg_temp.subdivision_observe(scope) FROM held WHERE result->>'reason'='item_budget';
COMMIT;
\else

DO $test$
<<scenario>>
DECLARE
  scope jsonb:=pg_temp.subdivision_scope();
  i uuid:=(scope->>'integrationId')::uuid;
  a uuid:=(scope->>'authorizationId')::uuid;
  floor_at timestamptz:=date_trunc('second',clock_timestamp())-interval '1 hour';
  upper_at timestamptz:=floor_at+interval '40 minutes 1 second';
  midpoint timestamptz:=floor_at+interval '20 minutes';
  enrollment uuid; original uuid; old_lease uuid; next_lease uuid; fresh uuid; stale uuid; receipt uuid; canonical uuid;
  original_row jsonb;
  role_name text; mutation text;
BEGIN
  enrollment:=pg_temp.subdivision_observe(scope);
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,enrollment,floor_at);
  original:=pg_temp.subdivision_observe(scope);
  old_lease:=jumia_order_private.open_native_order_window(i,original,upper_at);
  ASSERT old_lease IS NOT NULL, 'fixture could not issue native window';
  ASSERT to_regprocedure('jumia_order_private.record_native_order_read_pressure(uuid)') IS NOT NULL
    AND to_regprocedure('jumia_order_private.contract_native_order_window(uuid,uuid,uuid)') IS NOT NULL,
    format('native pre-effect subdivision unavailable: pressure=%s contract=%s',
      to_regprocedure('jumia_order_private.record_native_order_read_pressure(uuid)') IS NOT NULL,
      to_regprocedure('jumia_order_private.contract_native_order_window(uuid,uuid,uuid)') IS NOT NULL);

  fresh:=pg_temp.subdivision_observe(scope);
  ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS FALSE, 'unattested window recorded pressure';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh) IS NULL,
    'unknown coverage authorized subdivision';
  ASSERT pg_temp.subdivision_attest(scope,old_lease,floor_at+interval '30 minutes',40)->>'status'='ready';
  ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS TRUE, 'proven spacing pressure was not retained';
  ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS TRUE, 'exact live pressure replay did not acknowledge';
  ASSERT NOT jumia_order_private.finish_work_window(old_lease,upper_at), 'pressure masqueraded as member effects';
  ASSERT (SELECT completed_cursor IS NULL AND completed_lease_id IS NULL FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT jumia_order_private.contract_native_order_window(gen_random_uuid(),old_lease,fresh) IS NULL;
  ASSERT jumia_order_private.contract_native_order_window(old_lease,gen_random_uuid(),fresh) IS NULL;
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,original) IS NULL, 'reused lease observation contracted';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,enrollment) IS NULL, 'reused enrollment contracted';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,
    pg_temp.subdivision_observe(scope||'{"environment":"production"}')) IS NULL, 'wrong host contracted';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,
    pg_temp.subdivision_observe(pg_temp.subdivision_scope())) IS NULL, 'different physical scope contracted';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,
    (jumia_operational_private.open_observation(scope)->>'leaseId')::uuid) IS NULL, 'unsealed permit contracted';
  stale:=pg_temp.subdivision_observe(scope,300);
  PERFORM pg_sleep_until((SELECT 'epoch'::timestamptz+(o.evidence->>'expiresAt')::bigint*interval '1 ms'
    FROM jumia_operational_private.observation o WHERE o.id=stale));
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,stale) IS NULL, 'expired observation contracted';
  BEGIN
    canonical:=pg_temp.subdivision_import(i,old_lease,floor_at+interval '30 minutes');
    ASSERT canonical IS NOT NULL, 'fixture did not create the durable partial import';
    ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS FALSE, 'partial import admitted pressure';
    ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh) IS NULL, 'partial import abandoned';
    ASSERT EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=old_lease AND order_id=i::text||'-test-1'
      AND canonical_id=canonical);
    ASSERT EXISTS(SELECT FROM public.orders WHERE id=canonical);
    ASSERT (SELECT count(*)=1 FROM public.order_items WHERE order_id=canonical);
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;
  BEGIN
    -- A receipt from the existing signer has a logical shop/order scope,
    -- not a lease FK. Model an uncertain receipt without a current import.
    receipt:=gen_random_uuid();
    INSERT INTO jumia_order_private.notification_receipt(environment,merchant_id,shop_id,marketplace_key,order_id,
      baci_order_id,attempt_id,attempted_at,attempt_lease_id,attempt_expires_at)
      VALUES('staging',(scope->>'merchantId')::uuid,scope->>'shopId','market-ng',i::text||'-test-1',gen_random_uuid(),receipt,
        clock_timestamp(),gen_random_uuid(),clock_timestamp()+interval '4 seconds');
    ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS FALSE, 'uncertain delivery admitted pressure';
    ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh) IS NULL, 'uncertain receipt abandoned';
    ASSERT EXISTS(SELECT FROM jumia_order_private.notification_receipt WHERE attempt_id=receipt AND delivered_at IS NULL);
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;
  BEGIN
    ASSERT pg_temp.subdivision_attest(scope,old_lease,floor_at+interval '30 minutes',39) IS NULL,
      'fixture did not invalidate mismatched manifest';
    ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh) IS NULL,
      'a marker revived invalidated coverage';
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;

  SELECT to_jsonb(x)||jsonb_build_object('physical',concat(x.xmin,x.ctid)) INTO original_row
    FROM public.marketplace_integrations x WHERE id=i;
  next_lease:=jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh);
  ASSERT next_lease IS NOT NULL AND next_lease<>old_lease, 'exact pre-effect pressure did not subdivide';
  ASSERT (SELECT w.superseded_by=next_lease AND w.verified_lease_id IS NULL AND l.state='failed' AND w.finished_at IS NULL
    FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id WHERE w.id=old_lease);
  ASSERT (SELECT l.prior_cursor=floor_at AND l.upper_cursor=midpoint AND w.lower_cursor=floor_at AND l.id=w.id
    AND l.expires_at='epoch'::timestamptz+(o.evidence->>'expiresAt')::bigint*interval '1 ms'
    AND w.active_lease_id=next_lease AND w.verified_lease_id IS NULL AND NOT w.manifest_attested
    FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id
    JOIN jumia_order_private.native_observation_use u ON u.lease_id=l.id
    JOIN jumia_operational_private.observation o ON o.id=u.observation_id
    WHERE l.id=next_lease AND o.id=fresh), 'successor changed coverage bounds or did not pin fresh proof';
  ASSERT (SELECT completed_cursor IS NULL AND completed_lease_id IS NULL FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT NOT jumia_order_private.finish_work_window(old_lease,upper_at), 'retired lease finished';
  ASSERT NOT jumia_order_private.finish_work_window(next_lease,midpoint), 'successor inherited attestation';
  ASSERT pg_temp.subdivision_attest(scope,next_lease,midpoint,0)->>'status'='ready';
  ASSERT NOT jumia_order_private.finish_work_window(next_lease,upper_at), 'successor skipped old tail';
  ASSERT jumia_order_private.finish_work_window(next_lease,midpoint), 'bounded attested successor did not finish';
  ASSERT (SELECT completed_cursor=midpoint AND completed_lease_id=next_lease
    FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT (SELECT to_jsonb(x)||jsonb_build_object('physical',concat(x.xmin,x.ctid))=original_row
    FROM public.marketplace_integrations x WHERE id=i), 'legacy row changed';

  old_lease:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),upper_at);
  ASSERT (SELECT prior_cursor=midpoint AND lower_cursor=midpoint-interval '10 minutes'
    FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id=old_lease),
    'next read omitted remaining interval or expected overlap';
  ASSERT pg_temp.subdivision_attest(scope,old_lease,floor_at+interval '30 minutes',2)->>'status'='ready';
  ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS FALSE, 'ample time was treated as proof';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,pg_temp.subdivision_observe(scope)) IS NULL,
    'attestation alone authorized subdivision';
  ASSERT pg_temp.subdivision_attest(scope,old_lease,floor_at+interval '30 minutes',79,128)->>'reason'='item_budget';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh) IS NULL,
    'previously used successor observation was replayable';
  BEGIN
    UPDATE jumia_order_private.native_checkpoint SET completed_cursor=midpoint+interval '1 second' WHERE integration_id=i;
    ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,pg_temp.subdivision_observe(scope)) IS NULL,
      'changed native checkpoint generation authorized contraction';
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;
  fresh:=pg_temp.subdivision_observe(scope);
  next_lease:=jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh);
  ASSERT next_lease IS NOT NULL, 'established aggregate item overflow did not contract';
  ASSERT (SELECT w.lower_cursor=midpoint-interval '10 minutes' AND l.prior_cursor=midpoint
    AND l.upper_cursor=floor_at+interval '30 minutes'
    FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id WHERE w.id=next_lease);

  scope:=pg_temp.subdivision_scope();
  i:=(scope->>'integrationId')::uuid;
  upper_at:=floor_at+interval '1 second';
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.subdivision_observe(scope),floor_at);
  old_lease:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),upper_at);
  ASSERT old_lease IS NOT NULL;
  ASSERT pg_temp.subdivision_attest(scope,old_lease,upper_at,1,129)->>'reason'='member_item_limit';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,pg_temp.subdivision_observe(scope)) IS NULL;
  ASSERT pg_temp.subdivision_attest(scope,old_lease,upper_at,1001)->>'reason'='manifest_limit';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,pg_temp.subdivision_observe(scope)) IS NULL,
    'indivisible interval moved the floor or widened the range';
  ASSERT (SELECT active_lease_id=old_lease AND superseded_by IS NULL AND overflow_reason='manifest_limit'
    FROM jumia_order_private.work_window WHERE id=old_lease);
  ASSERT NOT jumia_order_private.finish_work_window(old_lease,upper_at), 'manifest overflow advanced coverage';

  scope:=pg_temp.subdivision_scope();
  i:=(scope->>'integrationId')::uuid;
  upper_at:=floor_at+interval '4 seconds';
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.subdivision_observe(scope),floor_at);
  old_lease:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope,600),upper_at);
  ASSERT pg_temp.subdivision_attest(scope,old_lease,upper_at,40)->>'status'='ready';
  ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS TRUE;
  PERFORM pg_sleep_until((SELECT l.expires_at FROM jumia_order_private.lease l WHERE l.id=old_lease));
  ASSERT jumia_order_private.record_native_order_read_pressure(old_lease) IS FALSE, 'expired lease accepted new pressure';
  ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,pg_temp.subdivision_observe(scope)) IS NOT NULL,
    'recorded pressure did not survive the old observation deadline';

  scope:=pg_temp.subdivision_scope();
  i:=(scope->>'integrationId')::uuid;
  upper_at:=floor_at+interval '4 seconds';
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.subdivision_observe(scope),floor_at);
  old_lease:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),upper_at);
  ASSERT pg_temp.subdivision_attest(scope,old_lease,upper_at,1001)->>'reason'='manifest_limit';
  ASSERT NOT jumia_order_private.finish_work_window(old_lease,upper_at);
  next_lease:=jumia_order_private.contract_native_order_window(old_lease,old_lease,pg_temp.subdivision_observe(scope));
  ASSERT (SELECT upper_cursor=floor_at+interval '2 seconds' FROM jumia_order_private.lease WHERE id=next_lease),
    'established manifest overflow did not issue a strictly shorter interval';

  -- Separate scopes: the 183000 physical stamp can change even following a
  -- rolled-back grant update when the fixture initially inserted that row.
  FOREACH mutation IN ARRAY ARRAY['integration','grant','rotation'] LOOP
    scope:=pg_temp.subdivision_scope();
    i:=(scope->>'integrationId')::uuid;
    a:=(scope->>'authorizationId')::uuid;
    upper_at:=floor_at+interval '40 minutes';
    ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.subdivision_observe(scope),floor_at);
    old_lease:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),upper_at);
    ASSERT pg_temp.subdivision_attest(scope,old_lease,upper_at,79,128)->>'reason'='item_budget';
    stale:=pg_temp.subdivision_observe(scope);
    CASE mutation
      WHEN 'integration' THEN UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=i;
      WHEN 'grant' THEN UPDATE public.jumia_authorizations SET token_expires_at=token_expires_at WHERE id=a;
      WHEN 'rotation' THEN
        UPDATE public.jumia_authorizations SET rotation_version=2 WHERE id=a;
        scope:=scope||'{"grantRevision":"2"}';
    END CASE;
    ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,stale) IS NULL,
      'stale physical observation contracted: '||mutation;
    fresh:=pg_temp.subdivision_observe(scope);
    ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_order_observation(fresh,scope));
    ASSERT jumia_order_private.contract_native_order_window(old_lease,old_lease,fresh) IS NULL,
      'fresh observation resurrected changed predecessor: '||mutation;
  END LOOP;

  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='jumia_order_private.native_order_read_pressure'::regclass);
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer','jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_schema_privilege(role_name,'jumia_order_private','USAGE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.record_native_order_read_pressure(uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.contract_native_order_window(uuid,uuid,uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.native_order_window_has_effects(jumia_order_private.lease)','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.native_order_read_pressure',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
  END LOOP;
END $test$;

DO $overlap$
DECLARE
  scope jsonb; i uuid; scenario text; ord text;
  floor_at timestamptz:=date_trunc('second',clock_timestamp())-interval '1 hour';
  first_upper timestamptz:=floor_at+interval '20 minutes'; upper_at timestamptz:=floor_at+interval '40 minutes';
  history uuid; latest uuid; carried_upper timestamptz; midpoint timestamptz;
  current_lease uuid; successor uuid; canonical uuid; attempt uuid; proof uuid; stamp jsonb;
  claims jsonb; issued numeric; overlap jumia_order_private.work_overlap;
BEGIN
  FOREACH scenario IN ARRAY ARRAY['direct','carried','stale_cache','orphan_attempt'] LOOP
    scope:=pg_temp.subdivision_scope();
    i:=(scope->>'integrationId')::uuid;
    ord:=i::text||'-test-1';
    ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.subdivision_observe(scope),floor_at);
    history:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),first_upper);
    ASSERT pg_temp.subdivision_attest(scope,history,first_upper,1)->>'status'='ready';
    canonical:=pg_temp.subdivision_import(i,history,first_upper,true);
    ASSERT canonical IS NOT NULL, 'fixture did not import and cache the historical member';
    PERFORM set_config('request.method','POST',true);
    issued:=floor(extract(epoch FROM clock_timestamp()));
    claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',history,'environment','staging',
      'order_id',ord,'canonical_id',canonical,'iat',issued,'exp',issued+12);
    PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_claim"}')::text,true);
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    attempt:=(public.write_jumia_order_scheduler_notification(history,ord,canonical,NULL)->>'attemptId')::uuid;
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    ASSERT attempt IS NOT NULL, 'fixture did not obtain real storage claim';
    PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_confirm"}')::text,true);
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    ASSERT public.write_jumia_order_scheduler_notification(history,ord,canonical,attempt)='{"status":"delivered"}'::jsonb;
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    ASSERT jumia_order_private.finish_work_window(history,first_upper), 'fixture did not finish historical native window';
    latest:=history;
    carried_upper:=first_upper;
    midpoint:=floor_at+interval '30 minutes';
    IF scenario='carried' THEN
      carried_upper:=first_upper+interval '1 minute';
      midpoint:=floor_at+interval '30 minutes 30 seconds';
      latest:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),carried_upper);
      ASSERT pg_temp.subdivision_attest(scope,latest,first_upper,1)->>'status'='ready';
      ASSERT pg_temp.subdivision_import(i,latest,first_upper,true)=canonical, 'fixture did not carry the historical native member';
      ASSERT EXISTS(SELECT FROM jumia_order_private.work_overlap WHERE window_id=latest AND delivery_attempt_id=attempt);
      ASSERT jumia_order_private.finish_work_window(latest,carried_upper), 'fixture did not finish carried native window';
    END IF;
    current_lease:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),upper_at);
    ASSERT pg_temp.subdivision_attest(scope,current_lease,first_upper,40)->>'status'='ready';
    SELECT o.* INTO overlap FROM jumia_order_private.lease l
      CROSS JOIN LATERAL jumia_order_private.find_work_overlap(l,ord) o WHERE l.id=current_lease;
    ASSERT overlap.predecessor_window_id=latest AND overlap.delivery_attempt_id=attempt, 'fixture lacks exact 186000 overlap proof';
    proof:=pg_temp.subdivision_observe(scope);
    ASSERT jumia_order_private.record_native_order_read_pressure(current_lease) IS TRUE,
      'untouched next window was held by its proven delivered historical overlap';
    SELECT to_jsonb(n)||jsonb_build_object('physical',concat(n.xmin,n.ctid)) INTO stamp
      FROM jumia_order_private.notification_receipt n WHERE attempt_id=attempt;
    IF scenario='stale_cache' THEN
      BEGIN
        UPDATE public.jumia_orders SET notification_sent=notification_sent WHERE id=overlap.cache_id;
        ASSERT jumia_order_private.record_native_order_read_pressure(current_lease) IS FALSE,
          'stale historical cache tuple did not hold';
        ASSERT jumia_order_private.contract_native_order_window(current_lease,current_lease,proof) IS NULL,
          'historical proof changed after pressure and nevertheless authorized contraction';
        RAISE SQLSTATE 'P9811';
      EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
      END;
    ELSIF scenario='orphan_attempt' THEN
      UPDATE jumia_order_private.notification_receipt SET attempt_lease_id=gen_random_uuid() WHERE attempt_id=attempt;
      ASSERT (SELECT (jumia_order_private.find_work_overlap(l,ord)).delivery_attempt_id=attempt
        FROM jumia_order_private.lease l WHERE id=current_lease), 'fixture did not keep 186000 match while orphaning the attempt';
      ASSERT jumia_order_private.record_native_order_read_pressure(current_lease) IS FALSE, 'orphaned delivered attempt admitted pressure';
      ASSERT jumia_order_private.contract_native_order_window(current_lease,current_lease,proof) IS NULL, 'orphaned delivered attempt contracted';
    ELSE
      successor:=jumia_order_private.contract_native_order_window(current_lease,current_lease,proof);
      ASSERT successor IS NOT NULL, 'untouched next window could not contract with proven historical overlap';
      ASSERT (SELECT l.prior_cursor=carried_upper AND w.lower_cursor=carried_upper-interval '10 minutes' AND l.upper_cursor=midpoint
        FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id=successor);
      ASSERT (SELECT to_jsonb(n)||jsonb_build_object('physical',concat(n.xmin,n.ctid))=stamp
        FROM jumia_order_private.notification_receipt n WHERE attempt_id=attempt), 'subdivision rewrote the prior delivery receipt';
    END IF;
    ASSERT (SELECT completed_cursor=carried_upper AND completed_lease_id=latest
      FROM jumia_order_private.native_checkpoint WHERE integration_id=i), 'historical receipt altered the checkpoint';
  END LOOP;
END $overlap$;

ROLLBACK;
SELECT 'Native order subdivision: pressure, independent fresh observation, protected effects, and exact bounded advancement';
\endif
