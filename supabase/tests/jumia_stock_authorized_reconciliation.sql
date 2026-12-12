-- Only synthetic receipts; registered replay must leave no fixture state.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); tenant uuid:=gen_random_uuid(); source uuid:=gen_random_uuid();
  mode text; authority uuid; integration uuid; shop uuid; exchange uuid; proof uuid; lease uuid;
  b uuid; a uuid; f uuid; m uuid; sid uuid:='00000000-0000-4000-8000-000000002300';
  t timestamptz; n bigint; wire text:=encode(sha256(convert_to(
    '{"products":[{"sellerSku":"sku-rail","id":"00000000-0000-4000-8000-000000002300","stock":5}]}','UTF8')),'hex');
  k bytea:=sha256('synthetic binding'::bytea); seal bytea:=sha256('synthetic only'::bytea);
  original jsonb; scope jsonb; permit jsonb; evidence jsonb; auth_observation uuid; opened uuid; renewed uuid; replacement uuid;
  observed_ms bigint; effects jsonb; accepted jsonb; claim record; grantee text;
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.open_feed_reconciliation(uuid,uuid,jsonb,uuid)') IS NOT NULL,
    'accepted feeds need a current authorized renewal to read or settle';
  FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver','jumia_credential_loader'] LOOP
    ASSERT NOT has_function_privilege(grantee,'jumia_stock_private.open_feed_reconciliation(uuid,uuid,jsonb,uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(grantee,'jumia_stock_private.load_feed_reconciliation(uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(grantee,'jumia_stock_private.settle_authorized_feed(uuid,uuid,uuid,uuid,jsonb)','EXECUTE');
    ASSERT NOT has_table_privilege(grantee,'jumia_stock_private.reconciliation_scope','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',actor::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(tenant,actor,actor||'@example.test','Synthetic accepted reconciliation',actor::text,'pro','[]');
  INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity) VALUES(source,tenant,'Stock',100,5,5);
  TRUNCATE jumia_quota_private.slots;
  FOREACH mode IN ARRAY ARRAY['self_authorization','oauth'] LOOP
    BEGIN
      t:=clock_timestamp(); n:=floor(extract(epoch FROM t));
      authority:=gen_random_uuid(); integration:=gen_random_uuid(); shop:=gen_random_uuid(); exchange:=gen_random_uuid();
      b:=gen_random_uuid(); m:=gen_random_uuid(); proof:=gen_random_uuid(); lease:=gen_random_uuid(); f:=gen_random_uuid();
      IF mode='self_authorization' THEN
        INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
          VALUES(authority,tenant,repeat('c',64),repeat('v',64),t+interval '1 hour',1);
      END IF;
      INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,is_active,connection_method,
        jumia_authorization_id,marketplace_key,country_code,sync_config)
      VALUES(integration,tenant,'jumia',shop::text,true,mode,
        CASE WHEN mode='self_authorization' THEN authority END,CASE WHEN mode='oauth' THEN 'oauth' ELSE 'market-ng' END,
        'NG','{"stock":true}');
      IF mode='oauth' THEN
        INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
          sealed_sha256,verified_at,expires_at,token_expires_at)
        VALUES(exchange,authority,tenant,'staging',k,1,sha256(seal),t,t+interval '20 seconds',t+interval '1 hour');
        INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(exchange,integration,shop);
        ASSERT jumia_oauth_private.enroll_family(exchange,tenant,'staging',k,seal)=authority;
      END IF;
      INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,jumia_sku,jumia_shop_id,marketplace_key,
        jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
      VALUES(m,tenant,source,'synthetic assignment',shop::text,CASE WHEN mode='oauth' THEN 'oauth' ELSE 'market-ng' END,
        'sku-rail',sid::text,'synced',true,true);
      INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
        shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
      VALUES(b,lease,proof,t+interval '21 seconds',t+interval '20 seconds','staging',tenant,integration,shop,'market-ng',mode,1,
        sha256(convert_to(jsonb_build_array(jsonb_build_object('mappingId',m,'sellerSku','sku-rail','id',sid,'stock',5))::text,'UTF8')));
      INSERT INTO jumia_stock_private.source_approval(batch_id,lease_id,proof_id,environment,merchant_id,integration_id,shop_id,
        marketplace_key,connection_type,credential_revision,authorization_id,oauth_family_id,
        country_code,observed_at,expires_at,receipt_sha256,targets)
      VALUES(b,lease,proof,'staging',tenant,integration,shop,'market-ng',mode,1,CASE WHEN mode='self_authorization' THEN authority END,
        CASE WHEN mode='oauth' THEN authority END,'NG',clock_timestamp(),t+interval '10 seconds',sha256('synthetic scope'::bytea),
        jsonb_build_array(jsonb_build_object('mappingId',m,'localProductId',source,'localVariantId',NULL,
          'sellerSku','sku-rail','referenceId',sid,'outboundSid',sid)));
      ASSERT jumia_stock_private.prepare_source_frame(b);
      a:=(jumia_stock_private.commit_source_stock_attempt(b,lease,proof,authority,gen_random_uuid(),n,n+15,wire)->>'attemptId')::uuid;
      ASSERT a IS NOT NULL;
      original:=jsonb_build_object('merchantId',tenant,'integrationId',integration,'shopId',shop,'environment','staging',
        'connectionType',mode,'grantRevision','1')||CASE WHEN mode='oauth' THEN jsonb_build_object('familyId',authority)
          ELSE jsonb_build_object('authorizationId',authority,'countryCode','NG','marketplaceKey','market-ng') END;
      ASSERT jumia_stock_private.open_feed_reconciliation(b,gen_random_uuid(),original,NULL) IS NULL,
        'a missing feed ID cannot be guessed or released';
      ASSERT jumia_stock_private.record_acceptance(b,lease,a,f);
      ASSERT jumia_stock_private.open_feed_reconciliation(b,gen_random_uuid(),original,NULL) IS NULL,
        'an accepted feed is not, by itself, fresh authority';
      effects:=jsonb_build_array(jsonb_build_object('mappingId',m,'sellerSku','sku-rail','productId',sid,'stock',5,'outcome','applied'));
      scope:=original;
      FOR phase IN 1..2 LOOP
        permit:=jumia_operational_private.open_observation(scope);
        ASSERT permit IS NOT NULL;
        auth_observation:=(permit->>'leaseId')::uuid;
        observed_ms:=floor(extract(epoch FROM clock_timestamp())*1000);
        evidence:=jsonb_build_object('leaseId',auth_observation,'scope',scope,'shopId',shop,'orderCountries','["NG"]'::jsonb,
          'stockMarketplace','{"countryCode":"NG","marketplaceKey":"market-ng"}'::jsonb,
          'observedAt',observed_ms,'expiresAt',least((permit->>'expiresAt')::bigint,observed_ms+
            CASE WHEN mode='self_authorization' AND phase=1 THEN 1000 ELSE 5000 END));
        ASSERT jumia_operational_private.record_observation(evidence);
        ASSERT jumia_stock_private.open_feed_reconciliation(b,auth_observation,scope||'{"environment":"production"}',NULL) IS NULL;
        IF phase=1 THEN
          opened:=jumia_stock_private.open_feed_reconciliation(b,auth_observation,scope,NULL);
          ASSERT opened IS NOT NULL AND opened<>lease;
          ASSERT jumia_stock_private.open_feed_reconciliation(b,auth_observation,scope,NULL)=opened,
            'same observed scope should recover the already-issued read lease';
          accepted:=jumia_stock_private.load_feed_reconciliation(opened);
          ASSERT accepted->>'state'='accepted' AND accepted->>'feedId'=f::text AND accepted->>'attemptId'=a::text
            AND accepted#>>'{scope,grantRevision}'='1' AND accepted#>>'{mappings,0,id}'=sid::text;
          IF mode='self_authorization' THEN
            -- Losing readability of an old observation is not evidence of a
            -- newer revision. An unexpired predecessor is still reserved.
            UPDATE public.jumia_authorizations SET token_expires_at=token_expires_at WHERE id=authority;
            ASSERT jumia_stock_private.load_feed_reconciliation(opened) IS NULL;
            permit:=jumia_operational_private.open_observation(scope);
            ASSERT permit IS NOT NULL;
            replacement:=(permit->>'leaseId')::uuid;
            observed_ms:=floor(extract(epoch FROM clock_timestamp())*1000);
            ASSERT jumia_operational_private.record_observation(evidence||jsonb_build_object('leaseId',replacement,
              'observedAt',observed_ms,'expiresAt',least((permit->>'expiresAt')::bigint,observed_ms+5000)));
            ASSERT jumia_stock_private.open_feed_reconciliation(b,replacement,scope,opened) IS NULL,
              'an unreadable same-revision observation retired a still-live predecessor';
            PERFORM pg_sleep_until((SELECT expires_at FROM jumia_stock_private.reconciliation_lease WHERE lease_id=opened));
            renewed:=jumia_stock_private.open_feed_reconciliation(b,replacement,scope,opened);
            ASSERT renewed IS NOT NULL AND renewed<>opened,'expired predecessor could not renew at the same revision';
            ASSERT jumia_stock_private.load_feed_reconciliation(opened) IS NULL;
            opened:=renewed;
          END IF;
          IF mode='oauth' THEN
            SELECT * INTO STRICT claim FROM jumia_oauth_private.claim_refresh(
              authority,tenant,'staging',k,integration,shop,1,clock_timestamp()+interval '15 seconds');
            INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
            VALUES(claim.claim_id,sha256(seal),clock_timestamp(),clock_timestamp()+interval '1 hour');
            ASSERT jumia_oauth_private.confirm_refresh(authority,tenant,'staging',k,integration,shop,1,claim.claim_id,seal)=2;
          ELSE
            UPDATE public.jumia_authorizations SET rotation_version=2 WHERE id=authority;
          END IF;
          ASSERT jumia_stock_private.load_feed_reconciliation(opened) IS NULL,'rotated grant kept old scope readable';
          ASSERT jumia_stock_private.settle_authorized_feed(b,opened,a,f,effects) IS FALSE,'rotated grant could settle from the old lease';
          scope:=scope||'{"grantRevision":"2"}';
        ELSE
          ASSERT jumia_stock_private.open_feed_reconciliation(b,auth_observation,scope,gen_random_uuid()) IS NULL;
          renewed:=jumia_stock_private.open_feed_reconciliation(b,auth_observation,scope,opened);
          ASSERT renewed IS NOT NULL AND renewed<>opened,'same authority should be able to renew after rotation';
          accepted:=jumia_stock_private.load_feed_reconciliation(renewed);
          ASSERT accepted#>>'{scope,grantRevision}'='2' AND accepted->>'feedId'=f::text;
          ASSERT jumia_stock_private.load_feed_reconciliation(opened) IS NULL;
          ASSERT jumia_stock_private.settle_authorized_feed(b,renewed,a,gen_random_uuid(),effects) IS FALSE;
          ASSERT jumia_stock_private.settle_authorized_feed(b,renewed,a,f,effects);
          ASSERT jumia_stock_private.load_feed_reconciliation(renewed) IS NULL;
          ASSERT jumia_stock_private.settle_authorized_feed(b,renewed,a,f,effects) IS FALSE;
          ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots),'renewal/settlement must not mint another write or quota slot';
        END IF;
      END LOOP;
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
  END LOOP;
END $test$;
SELECT 'ok - accepted feeds renew or settle only under the exact current authorized scope';
ROLLBACK;
