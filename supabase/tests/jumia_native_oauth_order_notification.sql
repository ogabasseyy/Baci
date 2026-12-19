-- Actual OAuth manifest and canonical/cache proof, no sender or provider.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql

CREATE FUNCTION pg_temp.oauth_notification_seed(p_ttl bigint DEFAULT 10000) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE inputs jsonb:=pg_temp.native_oauth_effect_seed(p_ttl,2); input jsonb; effect jsonb; refs jsonb:='[]';
BEGIN
  FOR input IN SELECT value FROM jsonb_array_elements(inputs) LOOP
    effect:=jumia_order_private.import_native_oauth_order_member_with_cache((input->>'leaseId')::uuid,input->>'orderId',
      input->>'listingFingerprint',input->'projection',input->'items',input->'cacheFrame',input->'effectScope');
    ASSERT effect->'canonicalId' IS NOT NULL AND effect->>'jumiaOrderId'=input->>'orderId',
      'real current OAuth manifest member could not persist its canonical/cache unit';
    ASSERT jumia_order_private.lock_native_oauth_order_effect((input->>'leaseId')::uuid,input->>'orderId',
      (effect->>'canonicalId')::uuid) IS TRUE;
    refs:=refs||jsonb_build_array(jsonb_build_object('leaseId',input->'leaseId','orderId',input->'orderId',
      'canonicalId',effect->'canonicalId'));
  END LOOP;
  ASSERT jsonb_array_length(refs)=2;
  RETURN refs;
END $$;

CREATE FUNCTION pg_temp.oauth_notification_sa_after_association_change(p_origin uuid,p_order text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  origin record; l uuid:=gen_random_uuid(); integration uuid:=gen_random_uuid();
  sa_grant uuid:=gen_random_uuid(); b uuid; external_key text; refs jsonb:='[]'; cache_payload jsonb;
  shop text; checkpoint timestamptz:=date_trunc('second',clock_timestamp()); signed_at bigint;
  owner_id uuid; prior_claims text; prior_subject text; prior_role text;
BEGIN
  SELECT * INTO STRICT origin FROM jumia_order_private.native_oauth_notification_attempt a
    WHERE a.lease_id=p_origin AND a.order_id=p_order;
  SELECT user_id INTO STRICT owner_id FROM public.merchants WHERE id=origin.merchant_id AND user_id IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_delivery d WHERE d.attempt_id=origin.attempt_id);
  -- Generalize the mutable associations in the disposable fixture. Keep the
  -- historical OAuth attempt intact and build an independently signed SA proof.
  UPDATE public.marketplace_integrations SET is_active=false WHERE id=origin.integration_id;
  UPDATE public.orders SET external_id='prior-fixture-'||origin.order_id WHERE id=origin.canonical_id;
  -- Simulate pre-guard cache drift only in this disposable owner fixture.
  BEGIN
    UPDATE public.jumia_orders SET jumia_order_id='prior-fixture-'||origin.order_id WHERE id=origin.cache_id;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Jumia cache identity mismatch' THEN RAISE; END IF;
    ALTER TABLE public.jumia_orders DISABLE TRIGGER guard_jumia_cache_identity;
    UPDATE public.jumia_orders SET jumia_order_id='prior-fixture-'||origin.order_id WHERE id=origin.cache_id;
    ALTER TABLE public.jumia_orders ENABLE TRIGGER guard_jumia_cache_identity;
  END;
  shop:=replace(upper(origin.shop_id::text),'-','');
  ASSERT shop<>origin.shop_id::text AND shop::uuid=origin.shop_id,
    'signed SA fixture must use PostgreSQL-equivalent alternate UUID spelling';
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(sa_grant,origin.merchant_id,encode(sha256(sa_grant::text::bytea),'hex'),repeat('s',64),checkpoint+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(integration,origin.merchant_id,'jumia',shop,'jumia-ng','NG',true,'self_authorization',sa_grant,
      checkpoint-interval '1 minute','{"orders":true}');
  INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
    country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at,page_complete)
    SELECT l,i.merchant_id,i.id,a.id,origin.environment,i.shop_id,i.marketplace_key,i.country_code,a.rotation_version,i.xmin,a.xmin,
      i.last_sync_at,i.sync_config,checkpoint,clock_timestamp(),clock_timestamp()+interval '1 minute',true
    FROM public.marketplace_integrations i JOIN public.jumia_authorizations a ON a.id=i.jumia_authorization_id WHERE i.id=integration;
  FOREACH external_key IN ARRAY ARRAY[origin.order_id,'unrelated-sa-fixture'] LOOP
    b:=gen_random_uuid();
    -- Attribute this legacy fixture insert to its existing synthetic owner only.
    prior_claims:=current_setting('request.jwt.claims',true);
    prior_subject:=current_setting('request.jwt.claim.sub',true);
    prior_role:=current_setting('request.jwt.claim.role',true);
    PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',owner_id)::text,true);
    PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    INSERT INTO public.orders(id,merchant_id,order_number,total,external_source,external_id,import_metadata)
      VALUES(b,origin.merchant_id,b::text,1,'jumia',external_key,jsonb_build_object(
        'platform','jumia','shopId',shop,'marketplaceKey','jumia-ng','jumiaOrderId',external_key));
    PERFORM set_config('request.jwt.claims',coalesce(prior_claims,''),true);
    PERFORM set_config('request.jwt.claim.sub',coalesce(prior_subject,''),true);
    PERFORM set_config('request.jwt.claim.role',coalesce(prior_role,''),true);
    INSERT INTO jumia_order_private.member(lease_id,order_id,baci_order_id) VALUES(l,external_key,b);
    cache_payload:=jsonb_build_object('merchant_id',origin.merchant_id,'jumia_order_id',external_key,
      'jumia_order_number','signed SA fixture','jumia_shop_id',shop,'marketplace_key','jumia-ng','status','pending',
      'customer_name','Fixture','customer_phone','','shipping_address','{}'::jsonb,'items','[{"id":"fixture"}]'::jsonb,
      'total_amount',1,'currency','NGN','created_at_jumia',checkpoint,'baci_order_id',b,'notification_sent',false);
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    PERFORM set_config('request.method','POST',true);
    PERFORM set_config('request.headers','{}',true);
    signed_at:=floor(extract(epoch FROM clock_timestamp()));
    PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage',
      'operation','cache','environment',origin.environment,'lease',l,'order_id',external_key,'iat',signed_at,'exp',signed_at+15)::text,true);
    ASSERT public.write_jumia_order_scheduler_cache(l,cache_payload),'the independent signed SA cache origin did not validate';
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    refs:=refs||jsonb_build_array(jsonb_build_object('leaseId',l,'orderId',external_key,'canonicalId',b,
      'environment',origin.environment,'merchantId',origin.merchant_id));
  END LOOP;
  RETURN refs;
END $$;

\if :{?oauth_notification_session_setup}
SELECT pg_temp.oauth_notification_seed();
COMMIT;
\elif :{?oauth_notification_sa_setup}
SELECT pg_temp.oauth_notification_sa_after_association_change(:'native_lease'::uuid,:'native_order');
COMMIT;
\else
SAVEPOINT exact_notification_contract;
DO $notification$
DECLARE
  refs jsonb:=pg_temp.oauth_notification_seed(); first jsonb:=refs->0; second jsonb:=refs->1; out jsonb;
  l jumia_order_private.lease; o text:=first->>'orderId'; b uuid:=(first->>'canonicalId')::uuid;
  other text:=second->>'orderId'; other_b uuid:=(second->>'canonicalId')::uuid; attempt uuid; role_name text;
  initial_quota bigint:=(SELECT count(*) FROM jumia_quota_private.slots); before_order jsonb; alternate_shop text;
BEGIN
  ASSERT to_regprocedure('jumia_order_private.claim_native_oauth_order_notification(uuid,text,uuid)') IS NOT NULL,
    'a real verified OAuth canonical/cache effect has no native once-only notification claim';
  ASSERT to_regprocedure('jumia_order_private.confirm_native_oauth_order_notification(uuid,text,uuid,uuid)') IS NOT NULL;
  ASSERT jumia_order_private.legacy_notification_shop_uuid('invalid-shop') IS NULL;
  ASSERT jumia_order_private.legacy_notification_shop_uuid(repeat(' ',256)||(first->>'leaseId')) IS NULL,
    'legacy matching must cap the input before trimming';
  SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=(first->>'leaseId')::uuid;
  ASSERT first->>'leaseId'=second->>'leaseId' AND o<>other AND b<>other_b;
  ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,o,b);
  ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,o,other_b) IS NULL;
  ASSERT jumia_order_private.claim_native_oauth_order_notification(gen_random_uuid(),o,b) IS NULL;
  ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,'unlisted',b) IS NULL;
  BEGIN
    PERFORM set_config('synchronous_commit','off',true);
    ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,o,b) IS NULL;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;

  FOREACH alternate_shop IN ARRAY ARRAY[l.shop_id,replace(upper(l.shop_id),'-',''),'{'||upper(l.shop_id)||'}'] LOOP
    BEGIN
      -- An alternate shop spelling in historical SA storage is the same
      -- logical external key, never OAuth proof or permission to send again.
      ASSERT alternate_shop::uuid=l.shop_id::uuid;
      INSERT INTO jumia_order_private.notification_receipt(environment,merchant_id,shop_id,marketplace_key,order_id,
        baci_order_id,attempt_id,attempted_at,delivered_at,attempt_lease_id,attempt_expires_at)
        VALUES(l.environment,l.merchant_id,alternate_shop,'jumia-ng',o,gen_random_uuid(),gen_random_uuid(),
          clock_timestamp()-interval '1 second',clock_timestamp(),gen_random_uuid(),clock_timestamp()+interval '1 second');
      ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,o,b) IS NULL,
        'a PostgreSQL-equivalent legacy SA UUID spelling released a duplicate OAuth permit';
      ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,o,b);
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
  END LOOP;

  BEGIN
    -- A retained historical attempt under different origin fields is neither
    -- reusable proof nor a vacancy in the logical external send fence.
    INSERT INTO jumia_order_private.native_oauth_notification_attempt(environment,merchant_id,shop_id,order_id,
      integration_id,family_id,window_id,lease_id,country_code,canonical_id,cache_id,attempt_id,attempted_at,attempt_expires_at)
      VALUES(l.environment,l.merchant_id,l.shop_id::uuid,o,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
        'KE',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp()-interval '1 minute',
        clock_timestamp()-interval '30 seconds');
    ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,o,b) IS NULL;
    ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,o,b);
    ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt)=1;
    RAISE SQLSTATE 'PT001';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;

  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt)=0;
  -- A truly non-UUID legacy key cannot collide or break safe UUID parsing.
  INSERT INTO jumia_order_private.notification_receipt(environment,merchant_id,shop_id,marketplace_key,order_id,
    baci_order_id,attempt_id,attempted_at,delivered_at,attempt_lease_id,attempt_expires_at)
    VALUES(l.environment,l.merchant_id,'independent-sa-store','jumia-ng',o,gen_random_uuid(),gen_random_uuid(),
      clock_timestamp()-interval '1 second',clock_timestamp(),gen_random_uuid(),clock_timestamp()+interval '1 second');
  out:=jumia_order_private.claim_native_oauth_order_notification(l.id,o,b);
  attempt:=(out->>'attemptId')::uuid;
  ASSERT attempt IS NOT NULL AND out=jsonb_build_object('status','claimed','attemptId',attempt,
    'expiresAt',floor(extract(epoch FROM l.expires_at)*1000)::bigint);
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt)=1;
  ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,o,b) IS NULL;
  ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,o,b);
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(l.id,o,b,gen_random_uuid()) IS NULL;
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(l.id,other,other_b,attempt) IS NULL;
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(gen_random_uuid(),o,b,attempt) IS NULL;
  BEGIN
    UPDATE jumia_order_private.native_oauth_notification_attempt SET attempted_at=attempted_at WHERE attempt_id=attempt;
    RAISE EXCEPTION 'OAuth attempt fence permitted an in-place update';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  SELECT jsonb_build_array(to_jsonb(c),c.xmin::text,c.ctid::text,to_jsonb(j),j.xmin::text,j.ctid::text) INTO STRICT before_order
    FROM public.orders c JOIN public.jumia_orders j ON j.baci_order_id=c.id WHERE c.id=b;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_delivery);
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(l.id,o,b,attempt) IS NOT DISTINCT FROM '{"status":"delivered"}'::jsonb;
  ASSERT jumia_order_private.confirm_native_oauth_order_notification(l.id,o,b,attempt) IS NULL;
  ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,o,b) IS NOT DISTINCT FROM '{"status":"delivered"}'::jsonb;
  ASSERT jumia_order_private.native_oauth_order_notification_delivered(l.id,o,b);
  ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,other,other_b);
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_attempt)=1;
  ASSERT (SELECT count(*) FROM jumia_order_private.native_oauth_notification_delivery)=1;
  BEGIN
    UPDATE jumia_order_private.native_oauth_notification_delivery SET delivered_at=delivered_at WHERE attempt_id=attempt;
    RAISE EXCEPTION 'OAuth confirmation permitted an in-place update';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=initial_quota;
  ASSERT EXISTS(SELECT FROM jumia_order_private.lease x WHERE x.id=l.id AND x.state='open' AND NOT x.page_complete);
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id AND c.completed_cursor IS NULL);
  ASSERT before_order=(SELECT jsonb_build_array(to_jsonb(c),c.xmin::text,c.ctid::text,to_jsonb(j),j.xmin::text,j.ctid::text)
    FROM public.orders c JOIN public.jumia_orders j ON j.baci_order_id=c.id WHERE c.id=b);

  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.claim_native_oauth_order_notification(uuid,text,uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.confirm_native_oauth_order_notification(uuid,text,uuid,uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.native_oauth_order_notification_delivered(uuid,text,uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.legacy_notification_shop_uuid(text)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_order_private.guard_sa_notification_oauth_attempt()','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.native_oauth_notification_attempt','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.native_oauth_notification_delivery','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
END $notification$;
ROLLBACK TO exact_notification_contract;

-- Each physical-drift case gets its own real canonical/cache unit. A deny-
-- only row stamp need not become valid again after an aborted tuple rewrite.
DO $drift$
DECLARE scenario text; first jsonb; order_id text; canonical uuid; claim uuid; l jumia_order_private.lease;
BEGIN
  FOREACH scenario IN ARRAY ARRAY['country','cache','items','entitlement'] LOOP
    BEGIN
      first:=pg_temp.oauth_notification_seed()->0;
      order_id:=first->>'orderId'; canonical:=(first->>'canonicalId')::uuid;
      SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=(first->>'leaseId')::uuid;
      claim:=(jumia_order_private.claim_native_oauth_order_notification(l.id,order_id,canonical)->>'attemptId')::uuid;
      ASSERT claim IS NOT NULL,'physical drift fixture did not start from an exact native claim';
      CASE scenario
        WHEN 'country' THEN UPDATE jumia_order_private.work_member m SET country_code=CASE WHEN m.country_code='KE' THEN 'NG' ELSE 'KE' END
          WHERE m.window_id=l.work_window_id AND m.order_id=first->>'orderId';
        WHEN 'cache' THEN UPDATE public.jumia_orders SET notification_sent=true WHERE baci_order_id=canonical;
        WHEN 'items' THEN UPDATE public.order_items i SET name=i.name||' synthetic edit' WHERE i.order_id=canonical;
        WHEN 'entitlement' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 hour' WHERE id=l.merchant_id;
      END CASE;
      ASSERT jumia_order_private.confirm_native_oauth_order_notification(l.id,order_id,canonical,claim) IS NULL,
        'unverified confirmation escaped '||scenario||' drift';
      ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,order_id,canonical) IS NULL;
      ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,order_id,canonical);
      ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_delivery);
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
  END LOOP;
END $drift$;
SELECT 'ok - exact OAuth notification attempt and confirmation, crossed evidence hold, no cursor, quota or cache effect';
ROLLBACK;
\endif
