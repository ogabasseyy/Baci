-- Owner-only synthetic contracts. The registered default branch rolls back.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;

CREATE FUNCTION pg_temp.stock_hint_seal(scope jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE opened jsonb; observed bigint; evidence jsonb;
BEGIN
  opened:=jumia_operational_private.open_observation(scope);
  ASSERT opened IS NOT NULL;
  observed:=jumia_operational_private.now_ms();
  evidence:=jsonb_build_object('leaseId',opened->'leaseId','scope',scope,'shopId',scope->'shopId',
    'orderCountries','["NG"]'::jsonb,'stockMarketplace','{"countryCode":"NG","marketplaceKey":"jumia-ng"}'::jsonb,
    'observedAt',observed,'expiresAt',least((opened->>'expiresAt')::bigint,observed+9500));
  ASSERT jumia_operational_private.record_observation(evidence);
  RETURN evidence;
END $$;

CREATE FUNCTION pg_temp.stock_hint_issue(mode text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  actor uuid:=gen_random_uuid(); tenant uuid:=gen_random_uuid(); product uuid:=gen_random_uuid();
  shop uuid:=gen_random_uuid(); integration uuid:=gen_random_uuid(); mapping uuid:=gen_random_uuid();
  authority uuid:=gen_random_uuid(); exchange uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid();
  parent_sid uuid:=gen_random_uuid(); seller constant text:=' Écran "XL" 新 '; ns text; n timestamptz;
  scope jsonb; seal jsonb; lookup jsonb; issued jsonb; wire text;
  envelope bytea:=sha256('synthetic fixture envelope'::bytea); binding bytea:=sha256('synthetic fixture binding'::bytea);
BEGIN
  ASSERT mode IN ('self_authorization','oauth');
  ns:=CASE WHEN mode='oauth' THEN 'oauth' ELSE 'jumia-ng' END;
  n:=clock_timestamp();
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor||'@example.test',n,n,'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',actor::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(tenant,actor,actor||'@example.test','Synthetic stock hint',actor::text,'pro','[]');
  INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity) VALUES(product,tenant,'Synthetic item',100,3,3);
  IF mode='self_authorization' THEN
    INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
      VALUES(authority,tenant,encode(sha256(authority::text::bytea),'hex'),repeat('s',64),n+interval '1 hour',1);
  END IF;
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,connection_method,marketplace_key,country_code,
    is_active,jumia_authorization_id,sync_config)
    VALUES(integration,tenant,'jumia',shop::text,mode,ns,'NG',true,
      CASE WHEN mode='self_authorization' THEN authority END,'{"stock":true}');
  IF mode='oauth' THEN
    INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
      sealed_sha256,verified_at,expires_at,token_expires_at)
      VALUES(exchange,authority,tenant,'staging',binding,1,sha256(envelope),n,n+interval '20 seconds',n+interval '1 hour');
    INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(exchange,integration,shop);
    ASSERT jumia_oauth_private.enroll_family(exchange,tenant,'staging',binding,envelope)=authority;
    PERFORM pg_sleep(0.003);
  END IF;
  INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,jumia_sku,jumia_shop_id,marketplace_key,
    jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
    VALUES(mapping,tenant,product,'synthetic assignment',shop::text,ns,seller,parent_sid::text,'synced',true,true);
  scope:=jsonb_build_object('merchantId',tenant,'integrationId',integration,'shopId',shop,'connectionType',mode,
    'grantRevision','1','environment','staging')||CASE WHEN mode='oauth' THEN jsonb_build_object('familyId',authority)
    ELSE jsonb_build_object('authorizationId',authority,'marketplaceKey','jumia-ng','countryCode','NG') END;
  seal:=pg_temp.stock_hint_seal(scope);
  lookup:=jumia_stock_private.open_stock_target_lookup((seal->>'leaseId')::uuid,scope,mapping);
  ASSERT lookup IS NOT NULL;
  issued:=jumia_stock_private.issue_stock_target_batch((lookup-'purpose')||jsonb_build_object('kind','stock-target-read-correlation',
    'productSetSid',parent_sid,'variationSid',sid,'observedAt',jumia_operational_private.now_ms()));
  ASSERT issued IS NOT NULL AND issued->>'status'='provisional', 'real 187000 issuance did not stage';
  wire:=encode(sha256(convert_to('{"products":[{"sellerSku":'||to_json(seller)::text||',"id":'||
    to_json(sid::text)::text||',"stock":3}]}','UTF8')),'hex');
  RETURN issued||jsonb_build_object('mappingId',mapping,'observationId',seal->'leaseId','sellerSku',seller,
    'sid',sid,'parentSid',parent_sid,'wire',wire,'marketplace',lookup->'marketplace');
END $$;

CREATE FUNCTION pg_temp.stock_hint_successor(f jsonb, saved public.jumia_product_mappings)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE later jsonb; lookup jsonb; issued jsonb;
BEGIN
  INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,jumia_sku,jumia_shop_id,marketplace_key,
    jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
    VALUES(saved.id,saved.merchant_id,saved.product_id,saved.jumia_sku,saved.jumia_shop_id,
      saved.marketplace_key,saved.jumia_seller_sku,saved.jumia_product_id,'synced',true,true);
  later:=pg_temp.stock_hint_seal(f->'scope');
  lookup:=jumia_stock_private.open_stock_target_lookup((later->>'leaseId')::uuid,f->'scope',saved.id);
  issued:=jumia_stock_private.issue_stock_target_batch((lookup-'purpose')||jsonb_build_object('kind','stock-target-read-correlation',
    'productSetSid',f->'parentSid','variationSid',f->'sid','observedAt',jumia_operational_private.now_ms()));
  ASSERT issued IS NOT NULL AND issued->'batchId'<>f->'batchId','real successor not issued in the synthetic fixture';
  RETURN issued||jsonb_build_object('observationId',later->'leaseId');
END $$;

\if :{?hint_prepare}
SELECT pg_temp.stock_hint_issue('self_authorization');
COMMIT;
\else
DO $test$
DECLARE
  f jsonb; scope jsonb; later jsonb; ready jsonb; expected jsonb; attempt uuid; renewal uuid; mode text; grantee text;
  b uuid; original uuid; proof uuid; mapping uuid; authority_key text; feed uuid; n bigint; conflict uuid;
  saved_mapping public.jumia_product_mappings%ROWTYPE; next_issue jsonb; outcomes jsonb;
BEGIN
  FOREACH mode IN ARRAY ARRAY['self_authorization','oauth'] LOOP
    f:=pg_temp.stock_hint_issue(mode); scope:=f->'scope';
    ASSERT to_regprocedure('jumia_stock_private.read_native_issued_stock_work_hint(jsonb,uuid)') IS NOT NULL,
      '187000 issued a real generation but the exact owner-private retained stock hint is missing';
    b:=(f->>'batchId')::uuid; original:=(f->>'observationId')::uuid; proof:=(f->>'proofId')::uuid;
    mapping:=(f->>'mappingId')::uuid; authority_key:=CASE WHEN mode='oauth' THEN 'familyId' ELSE 'authorizationId' END;
    expected:=jsonb_build_object('kind','reuse_new','batchId',b,'proofId',proof,'proofExpiresAt',f->'proofExpiresAt',
      'observationId',original);
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NOT DISTINCT FROM expected;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"grantRevision":"2"}',mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"environment":"production"}',mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,gen_random_uuid()) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||jsonb_build_object('merchantId',gen_random_uuid()),mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||jsonb_build_object('integrationId',gen_random_uuid()),mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||jsonb_build_object('shopId',gen_random_uuid()),mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||jsonb_build_object(authority_key,gen_random_uuid()),mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"extra":null}',mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"grantRevision":"01"}',mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"grantRevision":1}',mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"grantRevision":"9223372036854775808"}',mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"shopId":"00000000-0000-0000-0000-000000000000"}',mapping) IS NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint('[]',mapping) IS NULL;

    BEGIN
      UPDATE jumia_stock_private.batch SET payload_sha256=sha256('different synthetic frame'::bytea) WHERE id=b;
      ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NULL,
        'the source frame hash must match the exact retained batch';
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
    BEGIN
      INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
        VALUES(b,mapping,f->>'sellerSku',(f->>'sid')::uuid,3);
      ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NULL,
        'a new label with existing member evidence is not demonstrably unattempted';
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
    BEGIN
      -- A second unresolved row reserved for this exact mapping/environment,
      -- even when its proof and tenant do not match the requested scope.
      conflict:=gen_random_uuid();
      INSERT INTO jumia_stock_private.target_lookup(id,merchant_id,mapping_id,observation_id,scope,marketplace,source,opened_ms,expires_ms)
        SELECT conflict,gen_random_uuid(),mapping,gen_random_uuid(),t.scope,marketplace,source,opened_ms,expires_ms
        FROM jumia_stock_private.target_lookup t WHERE t.id=proof;
      INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
        shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
        SELECT conflict,gen_random_uuid(),conflict,lease_until,proof_until,environment,gen_random_uuid(),integration_id,
          shop_id,marketplace_key,connection_type,credential_revision,payload_sha256 FROM jumia_stock_private.batch WHERE id=b;
      INSERT INTO jumia_stock_private.target_issuance(lookup_id,batch_id,environment,mapping_id,shop_id,seller_sku,product_sid)
        SELECT conflict,conflict,environment,mapping,shop_id,seller_sku,product_sid
        FROM jumia_stock_private.target_issuance WHERE batch_id=b;
      ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NULL;
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;

    n:=floor(extract(epoch FROM clock_timestamp()));
    ready:=jumia_stock_private.commit_source_stock_attempt(b,(f->>'leaseId')::uuid,proof,(f->>'authorityId')::uuid,
      gen_random_uuid(),n,n+15,f->>'wire');
    attempt:=(ready->>'attemptId')::uuid;
    ASSERT attempt IS NOT NULL AND jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NULL;
    feed:=gen_random_uuid();
    ASSERT jumia_stock_private.record_acceptance(b,(f->>'leaseId')::uuid,attempt,feed);
    expected:=jsonb_build_object('kind','reconcile','batchId',b,'attemptId',attempt,'feedId',feed,'mappingId',mapping,
      'sellerSku',f->'sellerSku','marketplace',f->'marketplace','observationId',original);
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NOT DISTINCT FROM expected;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||'{"grantRevision":"2"}',mapping)
      IS NOT DISTINCT FROM expected;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope||jsonb_build_object(authority_key,gen_random_uuid()),mapping) IS NULL;
    ASSERT jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,mapping,f->>'sellerSku',original,scope,NULL) IS NULL;

    SELECT * INTO STRICT saved_mapping FROM public.jumia_product_mappings WHERE id=mapping;
    UPDATE public.jumia_product_mappings SET jumia_seller_sku='rebound' WHERE id=mapping;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NOT DISTINCT FROM expected;
    DELETE FROM public.jumia_product_mappings WHERE id=mapping;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NOT DISTINCT FROM expected;

    outcomes:=jsonb_build_array(jsonb_build_object('mappingId',mapping,'sellerSku',f->'sellerSku',
      'productId',f->'sid','stock',3,'outcome','applied'));
    BEGIN
      -- A synthetic historical receipt with no 185000 provenance may be
      -- retained, but cannot make a real 187000 rival actionable.
      renewal:=gen_random_uuid();
      INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at)
        VALUES(b,renewal,clock_timestamp()+interval '10 seconds');
      ASSERT jumia_stock_private.settle_feed(b,renewal,attempt,feed,outcomes);
      next_issue:=pg_temp.stock_hint_successor(f,saved_mapping);
      ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NULL,
        'an unverified settled predecessor concealed an uncertain conflict and exposed the newly issued rival';
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;

    PERFORM pg_sleep_until((SELECT date_trunc('milliseconds',accepted_at)+interval '1 millisecond'
      FROM jumia_stock_private.batch WHERE id=b));
    later:=pg_temp.stock_hint_seal(scope);
    renewal:=jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,mapping,f->>'sellerSku',
      (later->>'leaseId')::uuid,scope,NULL);
    ASSERT renewal IS NOT NULL;
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping)
      IS NOT DISTINCT FROM expected||jsonb_build_object('expectedPreviousLeaseId',renewal);
    ASSERT jumia_stock_private.settle_authorized_feed(b,renewal,attempt,feed,outcomes);
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NULL;

    next_issue:=pg_temp.stock_hint_successor(f,saved_mapping);
    ASSERT jumia_stock_private.read_native_issued_stock_work_hint(scope,mapping) IS NOT DISTINCT FROM
      jsonb_build_object('kind','reuse_new','batchId',next_issue->'batchId','proofId',next_issue->'proofId',
        'proofExpiresAt',next_issue->'proofExpiresAt','observationId',next_issue->'observationId'),
      'exact settlement history must not conceal a genuinely new generation';
  END LOOP;
  FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver',
    'jumia_credential_loader','jumia_order_scheduler','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(grantee,'jumia_stock_private.read_native_issued_stock_work_hint(jsonb,uuid)','EXECUTE');
  END LOOP;
END $test$;
SELECT 'ok - exact stored work hint, scope isolation, lost-send hold, deleted/rebound target and settlement for both modes';
ROLLBACK;
\endif
