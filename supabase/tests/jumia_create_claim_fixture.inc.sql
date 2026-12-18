CREATE TEMP TABLE create_fixture (
  user_id uuid, merchant_id uuid, integration_id uuid, grant_id uuid, shop_id uuid,
  product_id uuid, variant_id uuid, category_id uuid, selection_id uuid,
  batch_id uuid, proof_id uuid, epoch_id uuid, attribute_set_id uuid, pack jsonb,
  sibling_product_id uuid, accepted_category_id uuid, alternate_category_id uuid, sibling_pack jsonb
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.create_proof_claims(p_purpose text,p_jti uuid,p_target uuid DEFAULT NULL,p_batch uuid DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('role','jumia_preflight_proof_writer','aud','jumia-preflight-proof',
    'jumia_proof_context',p_purpose,'jumia_proof_environment','production','jumia_proof_target',p_target,
    'jumia_proof_batch',p_batch,'iat',t,'exp',t+15,'jti',p_jti))::text
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) fixture
$$;
GRANT EXECUTE ON FUNCTION pg_temp.create_proof_claims(text,uuid,uuid,uuid) TO jumia_preflight_proof_writer;

DO $enroll$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  shop uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  sibling uuid:=gen_random_uuid(); accepted_category uuid:=gen_random_uuid(); alternate_category uuid:=gen_random_uuid();
  ticket jsonb; observation_id uuid; epoch uuid;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'jumia-create-claim@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'jumia-create-claim@example.test','Jumia create claim','jumia-create-claim','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true),
    (accepted_category,m,'Accessory','accessory',true),(alternate_category,m,'Alternate','alternate',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Synthetic listing',12000,'active','R4-PARENT',5,5,true,true,'Gaming',c,'[]'),
      (sibling,m,'Adapter','Sibling family',5000,'active','R4-3',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.product_categories(product_id,category_id) VALUES(p,accepted_category);
  INSERT INTO public.product_variants(id,product_id,merchant_id,attributes,sku,stock_quantity,is_inventory_anchor)
    VALUES(v,p,m,'{"finish":"black"}','R4-1',5,false),
      ('ffffffff-ffff-4fff-bfff-ffffffffffff',p,m,'{"finish":"blue"}','R4-2',5,false);
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('d',64),repeat('x',64),clock_timestamp()+interval '1 hour',9007199254740993);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia',shop::text,'NG-RETAIL','NG',true,'self_authorization',a);
  SET LOCAL app.audit_actor_user_id TO DEFAULT;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.create_proof_claims('begin-enrollment',gen_random_uuid(),g),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',g);
  observation_id:=(ticket->>'observationId')::uuid;
  PERFORM set_config('request.jwt.claims',pg_temp.create_proof_claims('observe-enrollment',observation_id),true);
  epoch:=public.record_jumia_preflight_shops_observation(observation_id);
  RESET SESSION AUTHORIZATION;
  ASSERT epoch IS NOT NULL,'real R3 enrollment';
  INSERT INTO pg_temp.create_fixture(user_id,merchant_id,integration_id,grant_id,shop_id,product_id,
    variant_id,category_id,epoch_id,attribute_set_id,sibling_product_id,accepted_category_id,alternate_category_id)
    VALUES (u,m,g,a,shop,p,v,c,epoch,gen_random_uuid(),sibling,accepted_category,alternate_category);
END $enroll$;

DO $accept_and_prove$
DECLARE
  f pg_temp.create_fixture%ROWTYPE; s uuid; versions jsonb; accepted record; request jsonb; ticket jsonb;
  observation_id uuid; proof uuid; wire text; v_pack jsonb;
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  PERFORM set_config('request.jwt.claim.sub',f.user_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
  SET LOCAL ROLE authenticated;
  SELECT selection_id INTO s FROM public.create_jumia_product_export_selection(f.merchant_id,f.category_id);
  SELECT jsonb_agg(jsonb_build_object('productId',i.product_id,'sourceVersion',i.source_version) ORDER BY i.product_id)
    INTO versions FROM public.jumia_product_export_selection_items i WHERE i.selection_id=s;
  request:=jsonb_build_object('merchantId',f.merchant_id,'integrationId',f.integration_id,
    'businessClientCode','NG-RETAIL','idempotencyKey','jumia-r4-create-claim-test','selectionId',s,
    'sourceCategoryId',f.category_id,'productIds',jsonb_build_array(f.product_id,f.sibling_product_id),'sourceVersions',versions,
    'items',jsonb_build_array(jsonb_build_object('productId',f.product_id,'variantId',f.variant_id,
      'parentSku','R4-1','sellerSku','R4-1','jumiaCategoryCode','1900','mappingIntent','{}'::jsonb),
      jsonb_build_object('productId',f.product_id,'variantId','ffffffff-ffff-4fff-bfff-ffffffffffff',
      'parentSku','R4-1','sellerSku','R4-2','jumiaCategoryCode','1900','mappingIntent','{}'::jsonb),
      jsonb_build_object('productId',f.sibling_product_id,'variantId',NULL,
      'parentSku','R4-3','sellerSku','R4-3','jumiaCategoryCode','1901','mappingIntent','{}'::jsonb)));
  SELECT * INTO accepted FROM public.create_jumia_product_export_batch_intent(request);
  RESET ROLE;
  ASSERT accepted.total_items=3 AND accepted.status='preflight' AND NOT accepted.replayed,'real R2 acceptance of two families';
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.create_proof_claims('begin-accepted-proof',gen_random_uuid(),accepted.batch_id),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',accepted.batch_id);
  observation_id:=(ticket->>'observationId')::uuid;
  PERFORM set_config('request.jwt.claims',pg_temp.create_proof_claims('observe-accepted-proof',observation_id),true);
  proof:=public.record_jumia_preflight_shops_observation(observation_id);
  PERFORM set_config('request.jwt.claims',pg_temp.create_proof_claims('stamp-receipt',proof,NULL,accepted.batch_id),true);
  ASSERT public.stamp_jumia_preflight_proof(proof),'real R3 proof stamp';
  RESET SESSION AUTHORIZATION;
  -- Exact compact synthetic wire bytes, with a deliberate SKU order.
  wire:=format($wire${"shopId":"%s","products":[{"name":{"value":"Controller"},"description":{"value":"Synthetic listing"},"parentSku":"R4-1","sellerSku":"R4-2","variation":"Blue","brand":{"code":12,"name":"Synthetic"},"category":{"code":1900,"name":"Gaming"},"images":[{"url":"https://example.test/1.png","primary":true}],"price":{"currency":"USD","value":10},"businessClients":[{"businessClientCode":"NG-RETAIL","price":{"currency":"NGN","value":12000}}],"stock":5,"attributes":[{"name":"Finish","value":"Blue"}]},{"name":{"value":"Controller"},"description":{"value":"Synthetic listing"},"parentSku":"R4-1","sellerSku":"R4-1","variation":"Black","brand":{"code":12,"name":"Synthetic"},"category":{"code":1900,"name":"Gaming"},"images":[{"url":"https://example.test/1.png","primary":true}],"price":{"currency":"USD","value":10},"businessClients":[{"businessClientCode":"NG-RETAIL","price":{"currency":"NGN","value":12000}}],"stock":5,"attributes":[{"name":"Finish","value":"Black"}]}]}$wire$,f.shop_id);
  v_pack:=jsonb_build_object('businessClientCode','NG-RETAIL','attributeSetId',f.attribute_set_id,
    'categoryCode',1900,'wireBody',wire);
  wire:=format($wire${"shopId":"%s","products":[{"name":{"value":"Adapter"},"description":{"value":"Sibling family"},"parentSku":"R4-3","sellerSku":"R4-3","variation":"...","brand":{"code":12,"name":"Synthetic"},"category":{"code":1901,"name":"Gaming adapters"},"images":[{"url":"https://example.test/2.png","primary":true}],"price":{"currency":"USD","value":5},"businessClients":[{"businessClientCode":"NG-RETAIL","price":{"currency":"NGN","value":5000}}],"stock":5,"attributes":[]}]}$wire$,f.shop_id);
  UPDATE pg_temp.create_fixture SET selection_id=s,batch_id=accepted.batch_id,proof_id=proof,pack=v_pack,
    sibling_pack=jsonb_build_object('businessClientCode','NG-RETAIL','attributeSetId',gen_random_uuid(),
      'categoryCode',1901,'wireBody',wire);
END $accept_and_prove$;
