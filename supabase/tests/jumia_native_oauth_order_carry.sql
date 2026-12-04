-- Synthetic end-to-end fixtures only: actual selection, manifest, canonical
-- effects, delivered notifications, and terminal native checkpoints.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql

CREATE FUNCTION pg_temp.native_carry_deliver(input jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE l uuid:=(input->>'leaseId')::uuid; id text:=input->>'orderId'; effect jsonb; claim jsonb; canonical uuid;
BEGIN
  effect:=jumia_order_private.import_native_oauth_order_member_with_cache(l,id,
    input->>'listingFingerprint',input->'projection',input->'items',input->'cacheFrame',input->'effectScope');
  canonical:=(effect->>'canonicalId')::uuid;
  ASSERT canonical IS NOT NULL AND effect->>'jumiaOrderId'=id;
  claim:=jumia_order_private.claim_native_oauth_order_notification(l,id,canonical);
  ASSERT claim->>'status'='claimed';
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(l,id,canonical,(claim->>'attemptId')::uuid)
    ='{"status":"delivered"}';
  RETURN canonical;
END $$;

CREATE FUNCTION pg_temp.native_carry_next(origin uuid,p_upper timestamptz,p_members jsonb,p_ttl bigint DEFAULT 10000,
  p_adversarial_setup boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c jumia_order_private.native_checkpoint; receipt jsonb; request jsonb; result jsonb;
BEGIN
  SELECT c2.* INTO STRICT c FROM jumia_order_private.native_checkpoint c2 WHERE c2.completed_lease_id=origin;
  receipt:=jumia_order_private.open_native_oauth_order_selection(c.integration_id,
    pg_temp.native_effect_observation(c.scope,p_ttl),p_upper);
  ASSERT receipt IS NOT NULL;
  request:=jsonb_build_object('leaseId',receipt->'leaseId','credentialVersion',receipt->'credentialVersion',
    'scope',jsonb_build_object('merchantId',receipt#>'{row,merchant_id}','integrationId',receipt#>'{row,id}',
      'shopId',receipt#>'{row,shop_id}','environment',receipt->'environment','marketplaceKey','oauth',
      'countryCode',NULL,'authorizationId',NULL,'oauthAuthority',receipt->'oauthAuthority'),
    'priorCursor',receipt->'priorCursor','updatedAfter',receipt->'updatedAfter','updatedBefore',receipt->'checkpoint','members',p_members);
  -- Full-history replay can include the strengthened 209000 wrapper. For
  -- deliberately unproved historical or crossed-country fixtures only, use
  -- the fixed original attester so the 208000 hold itself can be exercised.
  IF p_adversarial_setup AND to_regprocedure('jumia_order_private.persist_native_oauth_order_manifest_v1(jsonb)') IS NOT NULL THEN
    result:=jumia_order_private.persist_native_oauth_order_manifest_v1(request);
  ELSE
    result:=jumia_order_private.attest_native_oauth_order_window(request);
  END IF;
  ASSERT result->>'status'='ready','fixture could not attest freshly observed successor';
  RETURN (receipt->>'leaseId')::uuid;
END $$;

CREATE FUNCTION pg_temp.native_carry_seed(p_empty boolean DEFAULT false,p_ttl bigint DEFAULT 10000,
  p_country text DEFAULT 'NG',p_extra_empty integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE inputs jsonb:=pg_temp.native_oauth_effect_seed(); original uuid:=(inputs#>>'{0,leaseId}')::uuid;
  anchor uuid:=original; current_id uuid; new_member jsonb; fresh jsonb; fresh_new jsonb; canonical uuid; step integer; upper_at timestamptz;
BEGIN
  canonical:=pg_temp.native_carry_deliver(inputs->0);
  PERFORM pg_temp.native_carry_deliver(inputs->1);
  ASSERT jumia_order_private.finish_native_oauth_order_window(original,'2004-01-01T12:40:00Z');
  IF p_empty THEN
    anchor:=pg_temp.native_carry_next(original,'2004-01-01T12:42:00Z','[]');
    ASSERT jumia_order_private.finish_native_oauth_order_window(anchor,'2004-01-01T12:42:00Z');
    ASSERT jumia_order_private.finish_native_oauth_order_window(original,'2004-01-01T12:40:00Z') IS FALSE,
      'old origin still exposed as latest terminal ACK';
  END IF;
  FOR step IN 1..p_extra_empty LOOP
    upper_at:='2004-01-01T12:42:00Z'::timestamptz+step*interval '1 second';
    anchor:=pg_temp.native_carry_next(anchor,upper_at,'[]');
    ASSERT jumia_order_private.finish_native_oauth_order_window(anchor,upper_at);
  END LOOP;
  new_member:=jsonb_build_object('orderId','oauth-carry-new','updatedAt','2004-01-01T12:44:00Z',
      'listingFingerprint','v1:sha256:'||repeat('c',64),'totalItems',2,'countryCode','KE');
  current_id:=pg_temp.native_carry_next(anchor,'2004-01-01T12:45:00Z',jsonb_build_array(jsonb_build_object(
    'orderId',inputs#>'{0,orderId}','updatedAt',inputs#>'{0,projection,updated_at}',
    'listingFingerprint',inputs#>'{0,listingFingerprint}','totalItems',inputs#>'{0,projection,expected_item_count}',
    'countryCode',p_country),new_member),p_ttl,p_country<>'NG' OR p_extra_empty>=32);
  fresh:=(inputs->0)||jsonb_build_object('leaseId',current_id);
  fresh_new:=(inputs->1)||jsonb_build_object('leaseId',current_id,'orderId',new_member->'orderId',
    'listingFingerprint',new_member->'listingFingerprint','projection',(inputs#>'{1,projection}')||jsonb_build_object(
      'updated_at',new_member->'updatedAt','order_number','JUMIA-NEW-'||current_id,
      'customer_email','jumia-oauth-carry-new@marketplace.usebaci.local','jumia_order_number','provider-number-new'),
    'cacheFrame',(inputs#>'{1,cacheFrame}')||'{"jumia_order_number":"provider-number-new"}'::jsonb);
  RETURN jsonb_build_object('input',fresh,'newInput',fresh_new,'originLease',original,'anchorLease',anchor,'canonical',canonical);
END $$;

CREATE FUNCTION pg_temp.native_carry_record(input jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  RETURN jumia_order_private.record_native_oauth_order_carried_completion((input->>'leaseId')::uuid,
    input->>'orderId',input->>'listingFingerprint',input->'projection',input->'items',input->'cacheFrame',input->'effectScope');
END
$$;

\if :{?oauth_carry_session_setup}
SELECT pg_temp.native_carry_seed(true,6500)->'input';
COMMIT;
\else
DO $availability$
DECLARE seed jsonb; input jsonb; current_id uuid;
BEGIN
  seed:=pg_temp.native_carry_seed(true); input:=seed->'input'; current_id:=(input->>'leaseId')::uuid;
  ASSERT (SELECT count(*)=2 FROM jumia_order_private.work_member WHERE window_id=current_id);
  IF to_regprocedure('jumia_order_private.record_native_oauth_order_carried_completion(uuid,text,text,jsonb,jsonb,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'an exact mixed-country delivered terminal cannot carry an unchanged overlapping current member';
  END IF;
  ASSERT jumia_order_private.native_oauth_order_carry_candidate(current_id,input->>'orderId');
  ASSERT pg_temp.native_carry_record(input);
  ASSERT jumia_order_private.lock_native_oauth_order_carried_completion(current_id,input->>'orderId');
  -- Reuse the synthetic fixed provider order IDs only after this local case
  -- is rolled back; the real global cache/canonical collision fence stays on.
  RAISE SQLSTATE 'P2080';
EXCEPTION WHEN SQLSTATE 'P2080' THEN NULL;
END $availability$;

DO $positive_and_payload$
DECLARE seed jsonb; input jsonb; modified jsonb; current_id uuid; origin uuid; anchor uuid; canonical uuid; ext text;
  l jumia_order_private.lease; receipt jsonb; before_state jsonb; after_state jsonb; proc_id oid; role_name text;
  integrated boolean:=to_regprocedure('jumia_order_private.lock_native_oauth_finish_carry_rows(uuid,uuid)') IS NOT NULL;
BEGIN
  seed:=pg_temp.native_carry_seed(); input:=seed->'input'; current_id:=(input->>'leaseId')::uuid;
  origin:=(seed->>'originLease')::uuid; anchor:=(seed->>'anchorLease')::uuid; canonical:=(seed->>'canonical')::uuid;
  ext:=input->>'orderId';
  SELECT v.* INTO STRICT l FROM jumia_order_private.lease v WHERE v.id=current_id;
  ASSERT origin=anchor;
  ASSERT jumia_order_private.native_oauth_order_carry_candidate(current_id,ext);
  ASSERT NOT jumia_order_private.native_oauth_order_carry_candidate(current_id,'oauth-carry-new');
  ASSERT NOT jumia_order_private.native_oauth_order_carry_candidate(origin,ext);
  ASSERT NOT jumia_order_private.lock_native_oauth_order_carried_completion(current_id,ext);
  FOREACH modified IN ARRAY ARRAY[
    jsonb_set(input,'{leaseId}',to_jsonb(origin)),
    jsonb_set(input,'{orderId}','"oauth-carry-new"'),
    jsonb_set(input,'{listingFingerprint}',to_jsonb('v1:sha256:'||repeat('d',64))),
    jsonb_set(input,'{projection,tax_amount}','0.99'),
    jsonb_set(input,'{items,0,price}','99.99'),
    jsonb_set(input,'{items,0,fulfillment_data,seller_sku}','"other-SKU"'),
    jsonb_set(input,'{items}','[]'),
    jsonb_set(input,'{cacheFrame,items,0,paidPrice}','99.99'),
    jsonb_set(input,'{effectScope,countryCode}','"KE"'),
    jsonb_set(input,'{effectScope,itemAuthorities,0,shopId}',to_jsonb(gen_random_uuid()))
  ] LOOP
    ASSERT pg_temp.native_carry_record(modified) IS FALSE,'changed fresh overlap input was accepted';
  END LOOP;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=current_id);
  SELECT jsonb_build_array(
    (SELECT to_jsonb(c) FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id),
    (SELECT to_jsonb(s) FROM public.marketplace_integrations s WHERE s.id=l.integration_id),
    (SELECT jsonb_build_array(o.xmin::text,o.ctid::text,to_jsonb(o)) FROM public.orders o WHERE o.id=canonical),
    (SELECT jsonb_agg(jsonb_build_array(i.xmin::text,i.ctid::text,to_jsonb(i)) ORDER BY i.id) FROM public.order_items i WHERE i.order_id=canonical),
    (SELECT jsonb_build_array(j.xmin::text,j.ctid::text,to_jsonb(j)) FROM public.jumia_orders j WHERE j.baci_order_id=canonical),
    (SELECT count(*) FROM jumia_order_private.native_oauth_order_effect e WHERE e.integration_id=l.integration_id),
    (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt a WHERE a.integration_id=l.integration_id)
  ) INTO before_state;
  ASSERT pg_temp.native_carry_record(input) IS TRUE;
  SELECT to_jsonb(k)||jsonb_build_object('xmin',k.xmin::text,'ctid',k.ctid::text) INTO STRICT receipt
    FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=current_id AND k.order_id=ext;
  ASSERT receipt->>'window_id'=l.work_window_id::text AND receipt->>'country_code'='NG'
    AND receipt->>'origin_lease_id'=origin::text AND receipt->>'canonical_id'=canonical::text;
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_delivery d
    WHERE d.attempt_id=(receipt->>'attempt_id')::uuid);
  ASSERT pg_temp.native_carry_record(input) IS TRUE;
  ASSERT (SELECT (to_jsonb(k)||jsonb_build_object('xmin',k.xmin::text,'ctid',k.ctid::text))=receipt
    FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=current_id AND k.order_id=ext);
  ASSERT jumia_order_private.lock_native_oauth_order_carried_completion(current_id,ext);
  ASSERT NOT jumia_order_private.lock_native_oauth_order_carried_completion(current_id,'oauth-carry-new');
  ASSERT jumia_order_private.claim_native_oauth_order_notification(current_id,ext,canonical) IS NULL;
  ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(current_id,ext,canonical);
  ASSERT jumia_order_private.finish_native_oauth_order_window(current_id,'2004-01-01T12:45:00Z') IS FALSE;
  SELECT jsonb_build_array(
    (SELECT to_jsonb(c) FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id),
    (SELECT to_jsonb(s) FROM public.marketplace_integrations s WHERE s.id=l.integration_id),
    (SELECT jsonb_build_array(o.xmin::text,o.ctid::text,to_jsonb(o)) FROM public.orders o WHERE o.id=canonical),
    (SELECT jsonb_agg(jsonb_build_array(i.xmin::text,i.ctid::text,to_jsonb(i)) ORDER BY i.id) FROM public.order_items i WHERE i.order_id=canonical),
    (SELECT jsonb_build_array(j.xmin::text,j.ctid::text,to_jsonb(j)) FROM public.jumia_orders j WHERE j.baci_order_id=canonical),
    (SELECT count(*) FROM jumia_order_private.native_oauth_order_effect e WHERE e.integration_id=l.integration_id),
    (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt a WHERE a.integration_id=l.integration_id)
  ) INTO after_state;
  ASSERT before_state=after_state,'carry changed historical order, cache, delivery, effects or coverage';
  ASSERT pg_temp.native_carry_deliver(seed->'newInput')<>canonical,'new member did not use its own ordinary effect';
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_effect e WHERE e.lease_id=current_id
    AND e.order_id='oauth-carry-new');
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.native_oauth_order_effect e WHERE e.lease_id=current_id);
  -- 208000 alone must not complete a mixed window. 210000 instead provides
  -- the exact integrated proof, which may complete only once both members
  -- have passed the independent carry and direct-delivery checks above.
  ASSERT jumia_order_private.finish_native_oauth_order_window(current_id,'2004-01-01T12:45:00Z') IS NOT DISTINCT FROM integrated;
  IF NOT integrated THEN
    UPDATE jumia_order_private.work_window SET verified_lease_id=NULL WHERE id=l.work_window_id;
  ELSE
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id
      AND c.completed_lease_id=current_id AND c.completed_cursor='2004-01-01T12:45:00Z');
  END IF;
  ASSERT NOT jumia_order_private.lock_native_oauth_order_carried_completion(current_id,ext);

  FOREACH proc_id IN ARRAY ARRAY['jumia_order_private.native_oauth_order_carry_candidate(uuid,text)'::regprocedure::oid,
    'jumia_order_private.lock_native_oauth_order_carried_completion(uuid,text)'::regprocedure::oid,
    'jumia_order_private.record_native_oauth_order_carried_completion(uuid,text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure::oid,
    'jumia_order_private.find_native_oauth_order_carry_origin(uuid,text)'::regprocedure::oid,
    'jumia_order_private.lock_native_oauth_carry_origin_effect(jumia_order_private.native_oauth_order_effect)'::regprocedure::oid] LOOP
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
      'jumia_preflight_credential_reader'] LOOP
      ASSERT NOT has_function_privilege(role_name,proc_id,'EXECUTE');
      ASSERT NOT has_table_privilege(role_name,'jumia_order_private.native_oauth_order_carry',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
    END LOOP;
    ASSERT (SELECT NOT p.prosecdef FROM pg_proc p WHERE p.oid=proc_id);
    ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE p.oid=proc_id AND acl.grantee=0 AND acl.privilege_type='EXECUTE');
  END LOOP;
  RAISE SQLSTATE 'P2080';
EXCEPTION WHEN SQLSTATE 'P2080' THEN NULL;
END $positive_and_payload$;

\ir jumia_native_oauth_order_carry_holds.inc.sql
ROLLBACK;
\endif
