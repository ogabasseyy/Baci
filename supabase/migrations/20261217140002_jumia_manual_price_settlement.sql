-- No public completion endpoint or role grant. A future trusted observer
-- must issue one finite pass, bind both bounded reads to the recorded feed
-- and exact listing, and forward the original positive evidence. Never
-- release an unreceipted or rejected/ambiguous attempt from catalog alone.
BEGIN;

CREATE FUNCTION jumia_create_private.complete_manual_price_success(
  p_request uuid,p_attempt uuid,p_feed uuid,p_feed_body jsonb,p_catalog jsonb,
  p_read_started_at timestamptz,p_catalog_observed_at timestamptz
) RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  q public.jumia_product_update_requests;
  t timestamptz;
  product jsonb;
  member jsonb;
  target jsonb;
  client jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed'
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR NOT isfinite(p_read_started_at) OR NOT isfinite(p_catalog_observed_at)
    OR jsonb_typeof(p_feed_body)<>'object' OR jsonb_typeof(p_catalog)<>'object'
    OR octet_length(p_feed_body::text)>1048576 OR octet_length(p_catalog::text)>1048576
    OR p_feed_body ?| ARRAY['errors','data','code'] OR p_catalog ?| ARRAY['errors','data','code']
  THEN RETURN false; END IF;
  SELECT * INTO q FROM public.jumia_product_update_requests WHERE id=p_request AND operation='price'
    AND attempt_token=p_attempt AND feed_id=p_feed AND status IN ('processing','confirmed') FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  IF q.status='confirmed' THEN RETURN true; END IF;
  IF jumia_create_private.lock_create_receipt_key(q.environment,p_feed) IS NOT TRUE THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM jumia_create_private.create_receipt x WHERE x.environment=q.environment AND x.feed_id=p_feed)
  THEN RETURN false; END IF;
  t:=clock_timestamp();
  IF (p_read_started_at>=q.first_attempted_at AND p_catalog_observed_at>=p_read_started_at AND
    p_catalog_observed_at<=t AND t<p_read_started_at+interval '15 seconds') IS NOT TRUE THEN RETURN false; END IF;
  member:=p_feed_body#>'{feedItems,0}';
  IF (p_feed_body->>'feedSid'=p_feed::text AND p_feed_body->>'feedType'='PRICE_UPDATE'
    AND p_feed_body->>'status'='COMPLETED' AND p_feed_body->'total'='1'::jsonb
    AND p_feed_body->'completed'='1'::jsonb AND p_feed_body->'failed'='0'::jsonb
    AND nullif(btrim(p_feed_body->>'errorMessage'),'') IS NULL
    AND jsonb_array_length(p_feed_body->'feedItems')=1
    AND member->>'status'='COMPLETED' AND member->>'sellerSKU'=q.seller_sku
    AND member->>'productSid'=q.provider_product_id::text
    AND nullif(btrim(member->>'errorMessage'),'') IS NULL AND NOT (member ? 'errors')) IS NOT TRUE
  THEN RETURN false; END IF;
  product:=p_catalog#>'{products,0}';
  IF (p_catalog->'isLastPage'='true'::jsonb AND p_catalog->'nextToken'='null'::jsonb
    AND jsonb_array_length(p_catalog->'products')=1 AND product->>'id'=q.provider_product_id::text
    AND product#>>'{shop,id}'=q.shop_id AND product->>'parentSku'=q.parent_sku
    AND jsonb_array_length(product->'variations') BETWEEN 1 AND 2000) IS NOT TRUE THEN RETURN false; END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(product->'variations') a
    WHERE (jumia_create_private.create_evidence_uuid(a->'id') AND a->>'id'<>q.provider_product_id::text
      AND jsonb_typeof(a->'sellerSku')='string' AND jsonb_typeof(a->'variation')='string'
      AND jsonb_array_length(a->'businessClients')<=1 AND
      (jsonb_array_length(a->'businessClients')=0 OR
       (a#>>'{businessClients,0,code}'=q.business_client_code AND a#>>'{businessClients,0,countryCode}'=q.country_code)))
      IS NOT TRUE
  ) OR (
    SELECT count(*)<>count(DISTINCT lower(x->>'id')) OR count(*)<>count(DISTINCT (x->>'sellerSku') COLLATE "C")
      OR count(*)<>count(DISTINCT (x->>'variation') COLLATE "C")
    FROM jsonb_array_elements(product->'variations') x
  ) THEN RETURN false; END IF;
  SELECT x INTO target FROM jsonb_array_elements(product->'variations') x
    WHERE x->>'id'=q.provider_variation_id::text AND x->>'sellerSku'=q.seller_sku AND x->>'variation'=q.variation;
  client:=target#>'{businessClients,0}';
  IF (client->>'status'='ACTIVE' AND client#>>'{qc,status}'='APPROVED'
    AND client#>>'{price,localCurrency}'='NGN' AND client#>'{price,localValue}'=to_jsonb(q.canonical_value)
    AND coalesce(client#>'{price,salePrice}','null')='null'::jsonb) IS NOT TRUE THEN RETURN false; END IF;
  IF clock_timestamp()>=p_read_started_at+interval '15 seconds' OR clock_timestamp()<t THEN RETURN false; END IF;
  UPDATE public.jumia_product_update_requests SET status='confirmed',updated_at=clock_timestamp() WHERE id=p_request;
  RETURN true;
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION jumia_create_private.complete_manual_price_success(uuid,uuid,uuid,jsonb,jsonb,timestamptz,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer;
COMMIT;
