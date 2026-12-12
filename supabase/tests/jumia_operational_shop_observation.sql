-- Synthetic owner-only transport evidence. All fixtures roll back in replay.
BEGIN;
DO $$ BEGIN
  ASSERT to_regprocedure('jumia_operational_private.open_observation(jsonb)') IS NOT NULL,
    'missing private operational shop observation';
END $$;

CREATE FUNCTION pg_temp.jumia_verified_shops(
  p_permit jsonb,p_scope jsonb,p_countries jsonb,p_market jsonb
) RETURNS jsonb LANGUAGE sql VOLATILE AS $$
  SELECT jsonb_build_object('leaseId',p_permit->'leaseId','scope',p_scope,'shopId',p_scope->'shopId',
    'orderCountries',p_countries,'stockMarketplace',p_market,'observedAt',n,'expiresAt',
    least((p_permit->>'expiresAt')::bigint,n+5000))
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint n) c
$$;

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); sa uuid:=gen_random_uuid(); g uuid:=gen_random_uuid();
  oa uuid:=gen_random_uuid(); sibling uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  sa_shop uuid:=gen_random_uuid(); oa_shop uuid:=gen_random_uuid(); other_shop uuid:=gen_random_uuid(); proof uuid;
  binding bytea:=sha256('synthetic OAuth binding'::bytea); sealed bytea:=sha256('synthetic envelope'::bytea);
  sa_scope jsonb; oa_scope jsonb; sibling_scope jsonb; permit jsonb; witness jsonb; oa_proof uuid;
  oa_witness jsonb; sole jsonb:='{"marketplaceKey":"market-ng","countryCode":"NG"}';
  principal text; oid_value oid; sampled timestamptz; claim record;
BEGIN
  FOREACH principal IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
      'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_schema_privilege(principal,'jumia_operational_private','USAGE');
    FOR oid_value IN SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='jumia_operational_private' AND c.relkind='r' LOOP
      ASSERT NOT has_table_privilege(principal,oid_value,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
    END LOOP;
    FOR oid_value IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='jumia_operational_private' LOOP
      ASSERT NOT has_function_privilege(principal,oid_value,'EXECUTE');
    END LOOP;
  END LOOP;
  ASSERT NOT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='jumia_operational_private' AND c.relkind='r' AND NOT c.relrowsecurity);

  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','shops-proof@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'shops-proof@example.test','Operational shops fixture',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(g,m,repeat('e',64),repeat('s',64),clock_timestamp()+interval '1 hour',3);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id)
    VALUES(sa,m,'jumia',sa_shop::text,'market-ng','NG',true,'self_authorization',g),
      (oa,m,'jumia',oa_shop::text,'oauth','NG',true,'oauth',NULL),
      (sibling,m,'jumia',other_shop::text,'oauth','KE',true,'oauth',NULL);
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(
    id,family_id,merchant_id,environment,client_binding,shop_count,sealed_sha256,verified_at,expires_at,token_expires_at
  ) VALUES(e,f,m,'production',binding,2,sha256(sealed),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id)
    VALUES(e,oa,oa_shop),(e,sibling,other_shop);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,sealed)=f;

  sa_scope:=jsonb_build_object('merchantId',m,'integrationId',sa,'shopId',sa_shop,'environment','staging',
    'connectionType','self_authorization','authorizationId',g,'grantRevision','3','countryCode','NG','marketplaceKey','market-ng');
  oa_scope:=jsonb_build_object('merchantId',m,'integrationId',oa,'shopId',oa_shop,'environment','production',
    'connectionType','oauth','familyId',f,'grantRevision','1');
  sibling_scope:=oa_scope||jsonb_build_object('integrationId',sibling,'shopId',other_shop);
  ASSERT jumia_operational_private.open_observation(sa_scope||jsonb_build_object('merchantId',gen_random_uuid())) IS NULL;
  ASSERT jumia_operational_private.open_observation(sa_scope||jsonb_build_object('authorizationId',gen_random_uuid())) IS NULL;
  ASSERT jumia_operational_private.open_observation(sa_scope||'{"grantRevision":"2"}') IS NULL;
  ASSERT jumia_operational_private.open_observation(sa_scope||'{"countryCode":"KE"}') IS NULL;
  ASSERT jumia_operational_private.open_observation(sa_scope||'{"marketplaceKey":"default"}') IS NULL;
  ASSERT jumia_operational_private.open_observation(sa_scope||'{"shopId":"ffffffff-ffff-ffff-ffff-ffffffffffff"}') IS NULL;
  ASSERT jumia_operational_private.open_observation(oa_scope||'{"environment":"staging"}') IS NULL;
  ASSERT jumia_operational_private.open_observation(oa_scope||jsonb_build_object('integrationId',sibling)) IS NULL;
  ASSERT jumia_operational_private.open_observation(oa_scope||jsonb_build_object('authorizationId',g)) IS NULL;
  ASSERT jumia_operational_private.open_observation(oa_scope||jsonb_build_object('familyId',gen_random_uuid())) IS NULL;
  -- Unentitled and deactivated source rows do not mint or read proof.
  BEGIN
    UPDATE public.merchants SET plan_tier='free' WHERE id=m;
    ASSERT jumia_operational_private.open_observation(sa_scope) IS NULL;
    RAISE SQLSTATE 'P9002';
  EXCEPTION WHEN SQLSTATE 'P9002' THEN NULL; END;
  BEGIN
    UPDATE public.marketplace_integrations SET is_active=false WHERE id=sa;
    ASSERT jumia_operational_private.open_observation(sa_scope) IS NULL;
    RAISE SQLSTATE 'P9002';
  EXCEPTION WHEN SQLSTATE 'P9002' THEN NULL; END;

  permit:=jumia_operational_private.open_observation(sa_scope);
  ASSERT permit ?& ARRAY['leaseId','expiresAt'] AND permit-ARRAY['leaseId','expiresAt']='{}'::jsonb;
  proof:=(permit->>'leaseId')::uuid;
  ASSERT jumia_operational_private.read_observation(proof,sa_scope) IS NULL,'a nonce alone was authority';
  witness:=pg_temp.jumia_verified_shops(permit,sa_scope,'["NG"]',sole);
  ASSERT NOT jumia_operational_private.record_observation(witness||jsonb_build_object('leaseId',gen_random_uuid()));
  ASSERT NOT jumia_operational_private.record_observation(witness||jsonb_build_object('scope',sa_scope||'{"environment":"production"}'));
  ASSERT NOT jumia_operational_private.record_observation(witness||'{"orderCountries":["NG","NG"]}');
  ASSERT NOT jumia_operational_private.record_observation(witness||'{"orderCountries":["KE"]}');
  ASSERT NOT jumia_operational_private.record_observation(witness||'{"stockMarketplace":{"marketplaceKey":"foreign","countryCode":"NG"}}');
  ASSERT NOT jumia_operational_private.record_observation(witness||'{"observedAt":0}');
  ASSERT NOT jumia_operational_private.record_observation(witness||'{"expiresAt":9007199254740991}');
  ASSERT NOT jumia_operational_private.record_observation(witness||'{"body":{"token":"must-not-store"}}');
  ASSERT jumia_operational_private.record_observation(witness);
  ASSERT NOT jumia_operational_private.record_observation(witness),'one nonce sealed twice';
  ASSERT jumia_operational_private.read_observation(proof,sa_scope)=witness,'transport evidence changed or extraneous data escaped';
  ASSERT jumia_operational_private.read_observation(proof,sa_scope||'{"environment":"production"}') IS NULL;
  ASSERT jumia_operational_private.read_observation(proof,oa_scope) IS NULL;
  BEGIN
    UPDATE jumia_operational_private.observation SET evidence=witness||'{"stockMarketplace":null}' WHERE id=proof;
    RAISE EXCEPTION 'sealed proof could be rewritten';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    DELETE FROM jumia_operational_private.observation WHERE id=proof;
    RAISE EXCEPTION 'unexpired proof nonce could be erased';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.merchants SET plan_tier='free' WHERE id=m;
    ASSERT jumia_operational_private.read_observation(proof,sa_scope) IS NULL,'lost entitlement did not hold existing proof';
    RAISE SQLSTATE 'P9002';
  EXCEPTION WHEN SQLSTATE 'P9002' THEN NULL; END;
  -- Same-value credential write in this same transaction still increments
  -- the physical row version, unlike an xmin-only check.
  UPDATE public.jumia_authorizations SET token_expires_at=token_expires_at WHERE id=g;
  ASSERT jumia_operational_private.read_observation(proof,sa_scope) IS NULL,'changed SA grant revived proof';
  permit:=jumia_operational_private.open_observation(sa_scope);
  ASSERT permit IS NOT NULL;
  UPDATE public.marketplace_integrations SET marketplace_key='other' WHERE id=sa;
  UPDATE public.marketplace_integrations SET marketplace_key='market-ng' WHERE id=sa;
  ASSERT NOT jumia_operational_private.record_observation(pg_temp.jumia_verified_shops(permit,sa_scope,'["NG"]',sole)),
    'SA integration changed and restored while observation was in flight';

  permit:=jumia_operational_private.open_observation(oa_scope);
  ASSERT permit IS NOT NULL;
  oa_proof:=(permit->>'leaseId')::uuid;
  oa_witness:=pg_temp.jumia_verified_shops(permit,oa_scope,'["KE","NG"]','null');
  ASSERT NOT jumia_operational_private.record_observation(oa_witness||jsonb_build_object('stockMarketplace',sole)),
    'multi-country OAuth was represented as sole marketplace';
  ASSERT NOT jumia_operational_private.record_observation(oa_witness||'{"orderCountries":["NG","KE"]}');
  ASSERT jumia_operational_private.record_observation(oa_witness);
  ASSERT jumia_operational_private.read_observation(oa_proof,oa_scope)=oa_witness;
  ASSERT jumia_operational_private.read_observation(oa_proof,sibling_scope) IS NULL;
  permit:=jumia_operational_private.open_observation(sibling_scope);
  ASSERT jumia_operational_private.record_observation(pg_temp.jumia_verified_shops(permit,sibling_scope,'["NG"]',sole)),
    'sole market is selected-shop evidence even with sibling; not wire routing';
  SELECT * INTO STRICT claim FROM jumia_oauth_private.claim_refresh(
    f,m,'production',binding,sibling,other_shop,1,clock_timestamp()+interval '15 seconds');
  ASSERT jumia_operational_private.read_observation(oa_proof,oa_scope) IS NULL,'unknown sibling refresh kept OAuth authority';
  ASSERT jumia_operational_private.open_observation(oa_scope) IS NULL;
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(claim.claim_id,sha256(sealed),clock_timestamp(),clock_timestamp()+interval '1 hour');
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,sibling,other_shop,1,claim.claim_id,sealed)=2;
  ASSERT jumia_operational_private.read_observation(oa_proof,oa_scope) IS NULL,'rotation revived proof';
  ASSERT jumia_operational_private.open_observation(oa_scope||'{"grantRevision":"2"}') IS NOT NULL;
  DELETE FROM public.merchants WHERE id=m;
  ASSERT NOT EXISTS(SELECT FROM jumia_operational_private.observation WHERE merchant_id=m);
END $test$;
ROLLBACK;
