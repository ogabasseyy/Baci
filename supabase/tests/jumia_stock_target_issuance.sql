-- Synthetic owner-only contract; every fixture is rolled back.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;

CREATE FUNCTION pg_temp.stock_observation(p_scope jsonb, p_window_ms bigint DEFAULT 5000)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE opened jsonb; observation uuid; observed bigint;
BEGIN
  opened:=jumia_operational_private.open_observation(p_scope);
  ASSERT opened IS NOT NULL;
  observation:=(opened->>'leaseId')::uuid;
  observed:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',observation,'scope',p_scope,
    'shopId',p_scope->>'shopId','orderCountries','["NG"]'::jsonb,
    'stockMarketplace','{"marketplaceKey":"jumia-ng","countryCode":"NG"}'::jsonb,
    'observedAt',observed,'expiresAt',least(observed+p_window_ms,(opened->>'expiresAt')::bigint)));
  RETURN observation;
END $$;

DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); tenant uuid:=gen_random_uuid(); product uuid:=gen_random_uuid();
  variant uuid:=gen_random_uuid(); shop uuid; integration uuid; mapping uuid; grant_id uuid; exchange uuid;
  observation uuid; lookup jsonb; proof jsonb; issued jsonb; output_batch uuid; stale jsonb; role_name text;
  alternate jsonb; initial_observation uuid;
  parent_sid uuid:='bd4ad0cb-2ad5-4463-86da-46acda0660d2';
  variant_sid uuid:='9fa26354-0101-4465-97f9-78db896fa6bc';
  seller text:=' Écran "XL" 新 '; mode text; namespace text; scope jsonb; t timestamptz;
  envelope bytea:=sha256('synthetic sealed value'::bytea); binding bytea:=sha256('synthetic binding'::bytea);
  expected_wire jsonb; future_claim record; changes jsonb; slots integer;
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.open_stock_target_lookup(uuid,jsonb,uuid)') IS NOT NULL,
    'a trusted stock target read needs a private database-issued exact lookup nonce';
  ASSERT to_regprocedure('jumia_stock_private.issue_stock_target_batch(jsonb)') IS NOT NULL,
    'a positive stock target read needs a private one-shot source-frame writer';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver',
    'jumia_credential_loader','jumia_order_scheduler','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(role_name,'jumia_stock_private.open_stock_target_lookup(uuid,jsonb,uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_stock_private.issue_stock_target_batch(jsonb)','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.target_lookup','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.target_issuance','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',actor::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(tenant,actor,actor||'@example.test','Synthetic target nonce',actor::text,'pro','[]');
  INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity) VALUES(product,tenant,'Synthetic parent',100,17,0);
  INSERT INTO public.product_variants(id,product_id,merchant_id,stock_quantity) VALUES(variant,product,tenant,3);
  SELECT count(*) INTO slots FROM jumia_quota_private.slots;

  FOREACH mode IN ARRAY ARRAY['self_authorization','oauth'] LOOP
    BEGIN
      t:=clock_timestamp(); shop:=gen_random_uuid(); integration:=gen_random_uuid(); mapping:=gen_random_uuid();
      grant_id:=gen_random_uuid(); exchange:=gen_random_uuid(); namespace:=CASE WHEN mode='oauth' THEN 'oauth' ELSE 'jumia-ng' END;
      IF mode='self_authorization' THEN
        INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
          VALUES(grant_id,tenant,repeat('c',64),repeat('s',64),t+interval '1 hour',1);
      END IF;
      INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,connection_method,marketplace_key,country_code,
        is_active,jumia_authorization_id,sync_config)
        VALUES(integration,tenant,'jumia',shop::text,mode,namespace,'NG',true,
          CASE WHEN mode='self_authorization' THEN grant_id END,'{"stock":true}');
      IF mode='oauth' THEN
        INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
          sealed_sha256,verified_at,expires_at,token_expires_at)
          VALUES(exchange,grant_id,tenant,'staging',binding,1,sha256(envelope),t,t+interval '20 seconds',t+interval '1 hour');
        INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(exchange,integration,shop);
        ASSERT jumia_oauth_private.enroll_family(exchange,tenant,'staging',binding,envelope)=grant_id;
        PERFORM pg_sleep(0.002);
      END IF;
      INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,variant_id,jumia_sku,jumia_shop_id,marketplace_key,
        jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
        VALUES(mapping,tenant,product,variant,'synthetic assignment',shop::text,namespace,seller,parent_sid::text,'synced',true,true);
      scope:=jsonb_build_object('merchantId',tenant,'integrationId',integration,'shopId',shop,'connectionType',mode,
        'grantRevision','1','environment','staging')||CASE WHEN mode='oauth' THEN jsonb_build_object('familyId',grant_id)
        ELSE jsonb_build_object('authorizationId',grant_id,'marketplaceKey','jumia-ng','countryCode','NG') END;
      observation:=pg_temp.stock_observation(scope);
      ASSERT jumia_stock_private.open_stock_target_lookup(observation,scope||'{"environment":"production"}',mapping) IS NULL;
      ASSERT jumia_stock_private.open_stock_target_lookup(observation,scope,gen_random_uuid()) IS NULL;
      lookup:=jumia_stock_private.open_stock_target_lookup(observation,scope,mapping);
      ASSERT lookup IS NOT NULL AND lookup->>'purpose'='stock-target-read' AND lookup->>'sellerSku'=seller
        AND lookup->'scope'=scope AND lookup->>'observationId'=observation::text,mode||' lookup did not bind scope and raw seller SKU';
      proof:=(lookup-'purpose')||jsonb_build_object('kind','stock-target-read-correlation','productSetSid',parent_sid,
        'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
      IF mode='self_authorization' AND current_setting('test.stock_issuance_commit',true)='on' THEN
        initial_observation:=pg_temp.stock_observation(scope,9500);
        alternate:=jumia_stock_private.open_stock_target_lookup(initial_observation,scope,mapping);
        ASSERT alternate IS NOT NULL AND alternate->>'lookupId'<>lookup->>'lookupId';
        alternate:=(alternate-'purpose')||jsonb_build_object('kind','stock-target-read-correlation','productSetSid',parent_sid,
          'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
        proof:=proof||jsonb_build_object('expiresAt',jumia_operational_private.now_ms()+2000);
      END IF;

      FOREACH changes IN ARRAY ARRAY[jsonb_build_object('observationId',gen_random_uuid()),jsonb_build_object('lookupId',gen_random_uuid()),
        jsonb_build_object('sellerSku',btrim(seller)),jsonb_build_object('scope',scope||'{"environment":"production"}'),
        jsonb_build_object('marketplace','{"countryCode":"GH","marketplaceKey":"jumia-gh"}'::jsonb),
        jsonb_build_object('productSetSid',gen_random_uuid()),jsonb_build_object('variationSid',parent_sid),
        jsonb_build_object('expiresAt',jumia_operational_private.now_ms()-1),jsonb_build_object('accessToken','synthetic-forbidden')]
      LOOP
        ASSERT jumia_stock_private.issue_stock_target_batch(proof||changes) IS NULL,mode||' accepted mismatched correlation';
      END LOOP;
      ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch WHERE merchant_id=tenant);

      issued:=jumia_stock_private.issue_stock_target_batch(proof);
      ASSERT issued->>'status'='provisional' AND issued->>'proofId'=lookup->>'lookupId',mode||' exact correlation did not issue';
      output_batch:=(issued->>'batchId')::uuid;
      expected_wire:=jsonb_build_array(jsonb_build_object('mappingId',mapping,'sellerSku',seller,'id',variant_sid,'stock',3));
      ASSERT EXISTS (SELECT FROM jumia_stock_private.batch b WHERE b.id=output_batch AND state='new' AND attempt_id IS NULL
        AND b.payload_sha256=sha256(convert_to(expected_wire::text,'UTF8')));
      ASSERT (SELECT wire_products FROM jumia_stock_private.source_frame s WHERE s.batch_id=output_batch)=expected_wire;
      ASSERT EXISTS (SELECT FROM jumia_stock_private.source_approval a WHERE a.batch_id=output_batch
        AND a.targets#>>'{0,referenceId}'=parent_sid::text AND a.targets#>>'{0,outboundSid}'=variant_sid::text
        AND CASE WHEN mode='oauth' THEN a.oauth_family_id ELSE a.authorization_id END=grant_id);
      ASSERT jumia_stock_private.recheck_source_frame(output_batch);
      ASSERT jumia_stock_private.issue_stock_target_batch(proof) IS NULL,'replaying a completed lookup cannot return a new or old receipt';
      ASSERT (SELECT count(*) FROM jumia_stock_private.batch WHERE merchant_id=tenant)=1;
      ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch_member m WHERE m.batch_id=output_batch);
      ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.dispatch_receipt r WHERE r.batch_id=output_batch);
      ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=slots;
      -- Issuance already holds these shared advisory keys: testing the
      -- conflicting identities directly avoids minting a second credential.
      BEGIN
        PERFORM jumia_stock_private.clear_expired_target_reservation('staging',gen_random_uuid(),gen_random_uuid(),
          'unrelated seller SKU',variant_sid);
        RAISE EXCEPTION 'a different shop and mapping escaped the provider SID fence';
      EXCEPTION WHEN lock_not_available THEN NULL;
      END;
      BEGIN
        PERFORM jumia_stock_private.clear_expired_target_reservation('staging',shop,gen_random_uuid(),seller,gen_random_uuid());
        RAISE EXCEPTION 'the same exact real shop/SKU escaped via another SID';
      EXCEPTION WHEN lock_not_available THEN NULL;
      END;
      -- The socket runner can discard the successful statement result and
      -- retain only its original input to verify replay from a second session.
      IF mode='self_authorization' AND current_setting('test.stock_issuance_commit',true)='on' THEN
        PERFORM set_config('test.stock_issuance_original',jsonb_build_object('original',proof,'alternate',alternate)::text,true);
        EXIT;
      END IF;

      -- Reverting to identical values does not rewind an independent nonce.
      BEGIN
        observation:=pg_temp.stock_observation(scope);
        stale:=jumia_stock_private.open_stock_target_lookup(observation,scope,mapping);
        ASSERT stale IS NOT NULL;
        stale:=(stale-'purpose')||jsonb_build_object('kind','stock-target-read-correlation','productSetSid',parent_sid,
          'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
        UPDATE public.product_variants SET stock_quantity=4 WHERE id=variant;
        UPDATE public.product_variants SET stock_quantity=3 WHERE id=variant;
        ASSERT jumia_stock_private.issue_stock_target_batch(stale) IS NULL,'source incarnation drift must hold';
        RAISE SQLSTATE 'PT002';
      EXCEPTION WHEN SQLSTATE 'PT002' THEN NULL;
      END;

      observation:=pg_temp.stock_observation(scope);
      stale:=jumia_stock_private.open_stock_target_lookup(observation,scope,mapping);
      ASSERT stale IS NOT NULL;
      stale:=(stale-'purpose')||jsonb_build_object('kind','stock-target-read-correlation','productSetSid',parent_sid,
        'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
      IF mode='oauth' THEN
        SELECT * INTO STRICT future_claim FROM jumia_oauth_private.claim_refresh(
          grant_id,tenant,'staging',binding,integration,shop,1,clock_timestamp()+interval '15 seconds');
        INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
          VALUES(future_claim.claim_id,sha256(envelope),clock_timestamp(),clock_timestamp()+interval '1 hour');
        ASSERT jumia_oauth_private.confirm_refresh(grant_id,tenant,'staging',binding,integration,shop,1,future_claim.claim_id,envelope)=2;
      ELSE
        UPDATE public.jumia_authorizations SET rotation_version=2 WHERE id=grant_id;
      END IF;
      ASSERT jumia_stock_private.issue_stock_target_batch(stale) IS NULL,'grant rotation invalidates the old issued lookup';
      ASSERT jumia_stock_private.open_stock_target_lookup(observation,scope,mapping) IS NULL;

      scope:=scope||'{"grantRevision":"2"}';
      PERFORM pg_sleep(0.002);
      observation:=pg_temp.stock_observation(scope,400);
      lookup:=jumia_stock_private.open_stock_target_lookup(observation,scope,mapping);
      ASSERT lookup IS NOT NULL;
      proof:=(lookup-'purpose')||jsonb_build_object('kind','stock-target-read-correlation','productSetSid',parent_sid,
        'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
      PERFORM pg_sleep_until(to_timestamp(((proof->>'expiresAt')::bigint+1)/1000.0));
      ASSERT jumia_stock_private.issue_stock_target_batch(proof) IS NULL,'expired lookup cannot provision a batch';
      ASSERT (SELECT count(*) FROM jumia_stock_private.batch WHERE merchant_id=tenant)=1;

      observation:=pg_temp.stock_observation(scope);
      lookup:=jumia_stock_private.open_stock_target_lookup(observation,scope,mapping);
      ASSERT lookup IS NOT NULL;
      proof:=(lookup-'purpose')||jsonb_build_object('kind','stock-target-read-correlation','productSetSid',parent_sid,
        'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
      INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,variant_id,jumia_sku,jumia_shop_id,marketplace_key,
        jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
        VALUES(gen_random_uuid(),tenant,product,variant,'alias',shop::text,'jumia-other',seller,variant_sid::text,'synced',true,true);
      ASSERT jumia_stock_private.issue_stock_target_batch(proof) IS NULL,'a late eligible alias precludes issuance';
      ASSERT jumia_stock_private.open_stock_target_lookup(observation,scope,mapping) IS NULL;
      UPDATE public.jumia_product_mappings SET sync_inventory=false WHERE merchant_id=tenant AND marketplace_key='jumia-other';
      UPDATE public.marketplace_integrations SET sync_config='{"stock":false}' WHERE id=integration;
      observation:=pg_temp.stock_observation(scope);
      ASSERT jumia_stock_private.open_stock_target_lookup(observation,scope,mapping) IS NULL,'stock-disabled scope cannot open a target lookup';
      UPDATE public.marketplace_integrations SET sync_config='{"stock":true}' WHERE id=integration;
      observation:=pg_temp.stock_observation(scope);
      lookup:=jumia_stock_private.open_stock_target_lookup(observation,scope,mapping);
      ASSERT lookup IS NOT NULL;
      proof:=(lookup-'purpose')||jsonb_build_object('kind','stock-target-read-correlation','productSetSid',parent_sid,
        'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
      UPDATE public.merchants SET plan_tier='free' WHERE id=tenant;
      ASSERT jumia_stock_private.issue_stock_target_batch(proof) IS NULL,'ended entitlement cannot issue a target frame';
      ASSERT (SELECT count(*) FROM jumia_stock_private.batch WHERE merchant_id=tenant)=1;
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
  END LOOP;
END $test$;
SELECT 'ok - owner-only stock target lookup and exact source issuance, no claim or dispatch';
SELECT coalesce(current_setting('test.stock_issuance_commit',true)='on',false) AS commit_issuance_fixture \gset
\if :commit_issuance_fixture
SELECT current_setting('test.stock_issuance_original');
COMMIT;
\else
ROLLBACK;
\endif
