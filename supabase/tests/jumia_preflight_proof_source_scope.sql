-- Synthetic corrupt source fixture. No external provider effect or live data.
BEGIN;
DO $test$
DECLARE
  u uuid:=gen_random_uuid(); uu uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); foreign_m uuid:=gen_random_uuid();
  g uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  own_v uuid:='ffffffff-ffff-4fff-8fff-ffffffffffff'; foreign_v uuid:='00000000-0000-4000-8000-000000000001';
  b uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); r uuid:=gen_random_uuid();
  digest text; receipt_scope jsonb; candidate jsonb; stamp boolean; claim jsonb; issued bigint; read_jwt jsonb;
  test_case text; parent_sku text;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'source-scope@example.test',now(),now(),'{}','{}'),
      (uu,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'foreign-scope@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'source-scope@example.test','Scope','proof-source-fixture','pro','[]'),
      (foreign_m,uu,'foreign-scope@example.test','Foreign','proof-foreign-fixture','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','PARENT',5,5,true,true,'Gaming',c,'[]');
  INSERT INTO public.product_variants(id,product_id,merchant_id,attributes,sku,stock_quantity,is_inventory_anchor)
    VALUES(own_v,p,m,'{"color":"silver"}','OWN',1,false);
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at)
    VALUES(a,m,repeat('b',64),repeat('x',64),now()+interval '1 hour');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','scope-shop','scope-business','NG',true,'self_authorization',a);
  INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
    shop_id,business_client_code,country_code,established_at)
    VALUES(e,g,a,m,'production','scope-shop','scope-business','NG',now()-interval '1 minute');
  INSERT INTO public.jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,business_client_code,
    country_code,selection_id,source_category_id,idempotency_key,request_contract,request_fingerprint,total_items)
    VALUES(b,m,g,'scope-shop','scope-business','NG',gen_random_uuid(),c,b::text,'{}',repeat('a',64),1);
  FOR test_case IN SELECT unnest(ARRAY['healthy','forged-parent','owned-parent-with-corruption']) LOOP
    BEGIN
      parent_sku:=CASE test_case WHEN 'forged-parent' THEN 'FOREIGN' ELSE 'OWN' END;
      IF test_case<>'healthy' THEN
        PERFORM set_config('app.audit_actor_user_id',u::text,true);
        INSERT INTO public.product_variants(id,product_id,merchant_id,attributes,sku,stock_quantity,is_inventory_anchor)
          VALUES(foreign_v,p,foreign_m,'{"color":"black"}','FOREIGN',1,false);
        SET LOCAL app.audit_actor_user_id TO DEFAULT;
      END IF;
      digest:=private.jumia_product_export_source_version_v1(m,p);
      INSERT INTO public.jumia_product_export_batch_items(id,batch_id,merchant_id,source_product_id,source_variant_id,
        product_id,variant_id,source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
        VALUES(i,b,m,p,own_v,p,own_v,digest,parent_sku,'OWN','1900','{}');
        -- Simulate the protected handoff for this direct SQL fixture only.
        INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
          SELECT x.id,x.jumia_shop_id,jumia_pf.expected_handoff(x.id)
          FROM public.jumia_product_export_batches x WHERE x.id = b;
      SET LOCAL app.audit_actor_user_id TO DEFAULT;

      -- A matching R2 digest by itself is not enough: R2 scoped the valid owned
      -- child but the corrupt foreign child sorts first in an unscoped query.
      receipt_scope:=jsonb_build_object('batchId',b,'merchantId',m,'integrationId',g,'authorizationId',a,'epochId',e,
        'environment','production','origin','https://vendor-api.jumia.com','shopId','scope-shop',
        'businessClientCode','scope-business','countryCode','NG','requestFingerprint',repeat('a',64),
        'sourceDigest',encode(sha256(convert_to(jsonb_build_array(jsonb_build_array(i,p,own_v,digest,parent_sku,'OWN','1900'))::text,'UTF8')),'hex'));
      INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
        VALUES(r,receipt_scope,clock_timestamp(),clock_timestamp()+interval '15 seconds');
      issued:=floor(extract(epoch FROM clock_timestamp()));
      read_jwt:=jsonb_build_object('role','jumia_preflight_proof_writer','aud','jumia-preflight-proof',
        'jumia_proof_context','read-candidate','jumia_proof_environment','production',
        'iat',issued,'exp',issued+15,'jti',gen_random_uuid());
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',read_jwt::text,true);
      candidate:=public.read_jumia_preflight_proof_candidate('production');
      PERFORM set_config('request.jwt.claims',(read_jwt||jsonb_build_object('jumia_proof_context',
        'stamp-receipt','jti',r,'jumia_proof_batch',b))::text,true);
      stamp:=public.stamp_jumia_preflight_proof(r);
      RESET SESSION AUTHORIZATION;

      -- Exercise the claim independently of the stamp denial.
      IF NOT stamp THEN
        INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id) VALUES(b,'production',a);
      END IF;
      SET LOCAL ROLE jumia_preflight_worker;
      PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_worker',
        'jumia_preflight_context','server-duplicate-preflight','jti',gen_random_uuid(),
        'iat',issued,'exp',issued+15)::text,true);
      claim:=public.claim_jumia_export_preflight('production');
      RESET ROLE;
      IF test_case='healthy' THEN
        ASSERT candidate IS NOT NULL AND stamp AND claim->>'batchId'=b::text,'healthy owned variant lost eligibility';
      ELSE
        ASSERT candidate IS NULL AND NOT stamp AND claim IS NULL, format(
          'foreign child affected canonical family (%s: read=%s stamped=%s claimed=%s)',
          test_case,candidate IS NOT NULL,stamp,claim IS NOT NULL);
        ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b);
      END IF;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;
END $test$;
ROLLBACK;
