CREATE FUNCTION pg_temp.observation_claims(
  p_context text,p_jti uuid,p_target uuid DEFAULT NULL,p_env text DEFAULT 'production',
  p_audience text DEFAULT 'jumia-preflight-proof',p_ttl integer DEFAULT 15
) RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_build_object('role','jumia_preflight_proof_writer','aud',p_audience,
    'jumia_proof_context',p_context,'jumia_proof_environment',p_env,
    'jumia_proof_target',p_target,'jumia_proof_batch',p_target,
    'iat',t,'exp',t+p_ttl,'jti',p_jti)::text
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) clock_fixture
$$;
GRANT EXECUTE ON FUNCTION pg_temp.observation_claims(text,uuid,uuid,text,text,integer) TO jumia_preflight_proof_writer;

CREATE FUNCTION pg_temp.observation_batch(
  p_merchant uuid,p_integration uuid,p_category uuid,p_product uuid,p_created_at timestamptz
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE b uuid:=gen_random_uuid();
BEGIN
  INSERT INTO public.jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,business_client_code,
    country_code,selection_id,source_category_id,idempotency_key,request_contract,request_fingerprint,total_items,created_at)
    VALUES(b,p_merchant,p_integration,'issuing-shop','issuing-business','NG',gen_random_uuid(),p_category,
      b::text,'{}',repeat('a',64),1,p_created_at);
  INSERT INTO public.jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,product_id,
    source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
    VALUES(b,p_merchant,p_product,p_product,private.jumia_product_export_source_version_v1(p_merchant,p_product),
      'OBSERVATION-ISSUANCE','OBSERVATION-ISSUANCE','1900','{}');
      -- Simulate the protected handoff for this direct SQL fixture only.
      INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
        SELECT x.id,x.jumia_shop_id,jumia_pf.expected_handoff(x.id)
        FROM public.jumia_product_export_batches x WHERE x.id = b;
  RETURN b;
END $$;

CREATE TEMP SEQUENCE issuance_wait_seen;
-- The invoker trigger runs inside the postgres-owned issuance RPC.
GRANT USAGE ON SEQUENCE pg_temp.issuance_wait_seen TO postgres;
CREATE FUNCTION pg_temp.delay_observation_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE jwt_expiry timestamptz:=to_timestamp((current_setting('request.jwt.claims')::jsonb->>'exp')::bigint);
BEGIN
  ASSERT clock_timestamp()<jwt_expiry;
  PERFORM nextval('pg_temp.issuance_wait_seen');
  PERFORM pg_sleep_until(jwt_expiry+interval '1 millisecond');
  RETURN NEW;
END $$;
