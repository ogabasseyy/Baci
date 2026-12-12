-- Registered checks exercise only synthetic owner activity and roll back.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;

CREATE FUNCTION pg_temp.seal_stock_lifecycle_observation(p_scope jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE opened jsonb; observed bigint; result jsonb;
BEGIN
  opened:=jumia_operational_private.open_observation(p_scope);
  ASSERT opened IS NOT NULL;
  observed:=jumia_operational_private.now_ms();
  result:=jsonb_build_object('leaseId',opened->'leaseId','scope',p_scope,'shopId',p_scope->'shopId',
    'orderCountries','["NG"]'::jsonb,'stockMarketplace','{"marketplaceKey":"jumia-ng","countryCode":"NG"}'::jsonb,
    'observedAt',observed,'expiresAt',least((opened->>'expiresAt')::bigint,observed+9500));
  ASSERT jumia_operational_private.record_observation(result);
  RETURN result;
END $$;

CREATE FUNCTION pg_temp.issue_stock_lifecycle_fixture(mode text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  actor uuid:=gen_random_uuid(); tenant uuid:=gen_random_uuid(); product uuid:=gen_random_uuid();
  variant uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid(); integration uuid:=gen_random_uuid();
  mapping uuid:=gen_random_uuid(); authority uuid:=gen_random_uuid(); exchange uuid:=gen_random_uuid();
  parent_sid uuid:=gen_random_uuid(); variant_sid uuid:=gen_random_uuid();
  seller constant text:=' Écran "XL" 新 '; namespace text; scope jsonb; t timestamptz;
  envelope bytea:=sha256('synthetic fixture envelope'::bytea); binding bytea:=sha256('synthetic fixture binding'::bytea);
  observed jsonb; lookup jsonb; evidence jsonb; issued jsonb;
BEGIN
  ASSERT mode IN ('self_authorization','oauth');
  namespace:=CASE WHEN mode='oauth' THEN 'oauth' ELSE 'jumia-ng' END;
  t:=clock_timestamp();
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor||'@example.test',t,t,'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',actor::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(tenant,actor,actor||'@example.test','Synthetic lifecycle',actor::text,'pro','[]');
  INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity) VALUES(product,tenant,'Synthetic parent',100,17,0);
  INSERT INTO public.product_variants(id,product_id,merchant_id,stock_quantity) VALUES(variant,product,tenant,3);
  IF mode='self_authorization' THEN
    INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
      VALUES(authority,tenant,encode(sha256(authority::text::bytea),'hex'),repeat('s',64),t+interval '1 hour',1);
  END IF;
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,connection_method,marketplace_key,country_code,
    is_active,jumia_authorization_id,sync_config)
    VALUES(integration,tenant,'jumia',shop::text,mode,namespace,'NG',true,
      CASE WHEN mode='self_authorization' THEN authority END,'{"stock":true}');
  IF mode='oauth' THEN
    INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
      sealed_sha256,verified_at,expires_at,token_expires_at)
      VALUES(exchange,authority,tenant,'staging',binding,1,sha256(envelope),t,t+interval '20 seconds',t+interval '1 hour');
    INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(exchange,integration,shop);
    ASSERT jumia_oauth_private.enroll_family(exchange,tenant,'staging',binding,envelope)=authority;
    PERFORM pg_sleep(0.003);
  END IF;
  INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,variant_id,jumia_sku,jumia_shop_id,marketplace_key,
    jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
    VALUES(mapping,tenant,product,variant,'synthetic assignment',shop::text,namespace,seller,parent_sid::text,'synced',true,true);
  scope:=jsonb_build_object('merchantId',tenant,'integrationId',integration,'shopId',shop,'connectionType',mode,
    'grantRevision','1','environment','staging')||CASE WHEN mode='oauth' THEN jsonb_build_object('familyId',authority)
    ELSE jsonb_build_object('authorizationId',authority,'marketplaceKey','jumia-ng','countryCode','NG') END;
  observed:=pg_temp.seal_stock_lifecycle_observation(scope);
  lookup:=jumia_stock_private.open_stock_target_lookup((observed->>'leaseId')::uuid,scope,mapping);
  ASSERT lookup IS NOT NULL;
  evidence:=(lookup-'purpose')||jsonb_build_object('kind','stock-target-read-correlation',
    'productSetSid',parent_sid,'variationSid',variant_sid,'observedAt',jumia_operational_private.now_ms());
  issued:=jumia_stock_private.issue_stock_target_batch(evidence);
  ASSERT issued->>'status'='provisional';
  RETURN jsonb_build_object('selected',jsonb_build_object('scope',scope,'marketplace',lookup->'marketplace',
    'mappingId',mapping,'sellerSku',seller),'observation',observed,
    'issued',jsonb_build_object('status','issued','batchId',issued->'batchId','proofId',issued->'proofId',
      'proofExpiresAt',issued->'proofExpiresAt'),'authority',authority,'lease',issued->'leaseId',
    'outboundSid',variant_sid,'sourceVariant',variant);
END $$;

-- Native fixture assertions start here.
DO $test$
DECLARE
  mode text; f jsonb; scope jsonb; selected jsonb; earlier jsonb; later jsonb; data jsonb; r jsonb; outcome jsonb;
  b uuid; proof uuid; observed uuid; m uuid; l uuid; authority uuid; sid uuid; variant uuid;
  attempt uuid; feed uuid; recon uuid; seller text; wire text; grantee text; n bigint;
  same_ms_acceptance timestamptz;
  slots bigint:=(SELECT count(*) FROM jumia_quota_private.slots);
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.load_issued_stock_work(uuid,uuid,uuid,uuid,jsonb)') IS NOT NULL,
    'a committed stock issue must have an owner-only exact work projection before the transport can send';
  FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver',
    'jumia_credential_loader','jumia_order_scheduler','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(grantee,
      'jumia_stock_private.load_issued_stock_work(uuid,uuid,uuid,uuid,jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(grantee,
      'jumia_stock_private.open_issued_feed_reconciliation(uuid,uuid,uuid,uuid,text,uuid,jsonb,uuid)','EXECUTE');
  END LOOP;
  FOREACH mode IN ARRAY ARRAY['self_authorization','oauth'] LOOP
    f:=pg_temp.issue_stock_lifecycle_fixture(mode);
    selected:=f->'selected'; scope:=selected->'scope'; seller:=selected->>'sellerSku'; m:=(selected->>'mappingId')::uuid;
    b:=(f#>>'{issued,batchId}')::uuid; proof:=(f#>>'{issued,proofId}')::uuid;
    observed:=(f#>>'{observation,leaseId}')::uuid;
    l:=(f->>'lease')::uuid; authority:=(f->>'authority')::uuid;
    sid:=(f->>'outboundSid')::uuid; variant:=(f->>'sourceVariant')::uuid;
    data:=jumia_stock_private.load_issued_stock_work(b,proof,observed,m,scope);
    ASSERT data IS NOT NULL AND data=jsonb_build_object('state','new','batchId',b,'leaseId',l,
      'proofId',proof,'authorityId',authority,'proofExpiresAt',f#>'{issued,proofExpiresAt}',
      'expiresAt',(f#>>'{issued,proofExpiresAt}')::bigint+30000,
      'scope',(scope-ARRAY['authorizationId','familyId','countryCode'])||'{"marketplaceKey":"jumia-ng"}'::jsonb,
      'mappings',jsonb_build_array(jsonb_build_object('mappingId',m,'sellerSku',seller,'id',sid,'stock',3))),
      mode||' did not project only the exact original wire and proof';
    ASSERT jumia_stock_private.load_issued_stock_work(b,gen_random_uuid(),observed,m,scope) IS NULL;
    ASSERT jumia_stock_private.load_issued_stock_work(b,proof,gen_random_uuid(),m,scope) IS NULL;
    ASSERT jumia_stock_private.load_issued_stock_work(b,proof,observed,gen_random_uuid(),scope) IS NULL;
    ASSERT jumia_stock_private.load_issued_stock_work(b,proof,observed,m,scope||'{"environment":"production"}') IS NULL;
    ASSERT jumia_stock_private.load_issued_stock_work(b,proof,observed,m,scope||'{"grantRevision":"2"}') IS NULL;
    BEGIN
      UPDATE public.product_variants SET stock_quantity=93 WHERE id=variant;
      ASSERT jumia_stock_private.load_issued_stock_work(b,proof,observed,m,scope) IS NULL;
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
    IF mode='self_authorization' THEN
      BEGIN
        UPDATE public.jumia_authorizations SET token_expires_at=clock_timestamp() WHERE id=authority;
        ASSERT jumia_stock_private.load_issued_stock_work(b,proof,observed,m,scope) IS NULL;
        RAISE SQLSTATE 'PT001';
      EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
      END;
    END IF;
    ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=slots;
    wire:=encode(sha256(convert_to('{"products":[{"sellerSku":'||to_json(seller)::text||
      ',"id":'||to_json(sid::text)::text||',"stock":3}]}','UTF8')),'hex');
    n:=floor(extract(epoch FROM clock_timestamp()));
    ASSERT jumia_stock_private.commit_source_stock_attempt(b,gen_random_uuid(),proof,authority,gen_random_uuid(),n,n+15,wire) IS NULL;
    r:=jumia_stock_private.commit_source_stock_attempt(b,l,proof,authority,gen_random_uuid(),n,n+15,wire);
    attempt:=(r->>'attemptId')::uuid;
    ASSERT attempt IS NOT NULL;
    slots:=slots+1;
    ASSERT jumia_stock_private.load_issued_stock_work(b,proof,observed,m,scope) IS NULL;
    ASSERT jumia_stock_private.commit_source_stock_attempt(b,l,proof,authority,gen_random_uuid(),n,n+15,wire) IS NULL;
    feed:=gen_random_uuid();
    ASSERT jumia_stock_private.record_acceptance(b,gen_random_uuid(),attempt,feed) IS FALSE;
    ASSERT jumia_stock_private.record_acceptance(b,l,gen_random_uuid(),feed) IS FALSE;
    -- Simulate exact microsecond acceptance within the distinct earlier
    -- seal's reported millisecond. Roll back this owner-only fixture row
    -- before testing the actual record_acceptance operation below.
    BEGIN
      earlier:=pg_temp.seal_stock_lifecycle_observation(scope);
      same_ms_acceptance:=to_timestamp((earlier->>'observedAt')::bigint/1000.0)+interval '999 microseconds';
      UPDATE jumia_stock_private.batch SET state='accepted',feed_id=feed,accepted_at=same_ms_acceptance WHERE id=b;
      ASSERT floor(extract(epoch FROM same_ms_acceptance)*1000)=(earlier->>'observedAt')::bigint
        AND same_ms_acceptance>to_timestamp((earlier->>'observedAt')::bigint/1000.0);
      ASSERT jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,m,seller,
        (earlier->>'leaseId')::uuid,scope,NULL) IS NULL,
        mode||' allowed a distinct pre-acceptance seal from the same millisecond to mint a renewal';
      ASSERT NOT EXISTS(SELECT FROM jumia_stock_private.reconciliation_lease WHERE batch_id=b);
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
    PERFORM pg_sleep(0.003);
    ASSERT jumia_stock_private.record_acceptance(b,l,attempt,feed);
    ASSERT jumia_stock_private.open_feed_reconciliation(b,observed,scope,NULL) IS NULL;
    PERFORM pg_sleep_until((SELECT date_trunc('milliseconds',accepted_at)+interval '1 millisecond'
      FROM jumia_stock_private.batch WHERE id=b));
    later:=pg_temp.seal_stock_lifecycle_observation(scope);
    ASSERT jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,m,seller,observed,scope,NULL) IS NULL;
    ASSERT jumia_stock_private.open_issued_feed_reconciliation(b,attempt,gen_random_uuid(),m,seller,
      (later->>'leaseId')::uuid,scope,NULL) IS NULL;
    ASSERT jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,gen_random_uuid(),seller,
      (later->>'leaseId')::uuid,scope,NULL) IS NULL;
    ASSERT jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,m,btrim(seller),
      (later->>'leaseId')::uuid,scope,NULL) IS NULL;
    ASSERT NOT EXISTS(SELECT FROM jumia_stock_private.reconciliation_lease WHERE batch_id=b);
    recon:=jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,m,seller,(later->>'leaseId')::uuid,scope,NULL);
    ASSERT recon IS NOT NULL AND recon<>l;
    r:=jumia_stock_private.load_feed_reconciliation(recon);
    ASSERT r->'mappings'=data->'mappings' AND r->>'feedId'=feed::text AND r->>'attemptId'=attempt::text;
    outcome:=jsonb_build_array(jsonb_build_object('mappingId',m,'sellerSku',seller,'productId',sid,'stock',3,'outcome','applied'));
    ASSERT jumia_stock_private.settle_authorized_feed(b,recon,attempt,gen_random_uuid(),outcome) IS FALSE;
    ASSERT jumia_stock_private.settle_authorized_feed(b,recon,attempt,feed,
      jsonb_build_array(outcome->0||jsonb_build_object('mappingId',gen_random_uuid()))) IS FALSE;
    ASSERT jumia_stock_private.settle_authorized_feed(b,recon,attempt,feed,outcome);
    ASSERT jumia_stock_private.load_feed_reconciliation(recon) IS NULL;
    ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=slots;
  END LOOP;
END $test$;
SELECT 'ok - exact issued stock work reaches one admission, acceptance, and later settlement for both modes';
ROLLBACK;
