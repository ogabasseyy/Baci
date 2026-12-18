BEGIN;
CREATE OR REPLACE FUNCTION public.resolve_jumia_preflight_claim_scope(p_claim jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  c jsonb; env text; claim_token uuid; target uuid; k uuid; grant_id uuid; b record;
  revision bigint; lease timestamptz; epoch uuid; receipt_id uuid; receipt_expiry timestamptz;
  receipt_scope jsonb; observed_at timestamptz; source_digest text; item_count bigint;
  seller_identity text; deadline timestamptz; started_at timestamptz; due_at timestamptz;
  opened_at timestamptz:=clock_timestamp(); checked_at timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  c:=jumia_pf.claim_scope_claims();
  IF c IS NULL OR jsonb_typeof(p_claim) IS DISTINCT FROM 'object' OR octet_length(p_claim::text)>524288
    OR ((p_claim->>'itemId') COLLATE "C" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') IS NOT TRUE
    OR (p_claim->>'environment') COLLATE "C" IS DISTINCT FROM (c->>'jumia_preflight_environment')
    OR (p_claim->>'claimToken') COLLATE "C" IS DISTINCT FROM (c->>'jumia_preflight_claim_token') THEN RETURN NULL; END IF;
  env:=c->>'jumia_preflight_environment'; claim_token:=(c->>'jumia_preflight_claim_token')::uuid;
  target:=(p_claim->>'itemId')::uuid;

  -- The item ID is only a locator; the signed live claim token must own its
  -- stored row. Follow stored relationships, never caller-owned scope fields.
  SELECT x.id,m.jumia_authorization_id INTO k,grant_id
    FROM public.jumia_product_export_batch_items i
    JOIN public.jumia_product_export_batches x ON x.id=i.batch_id AND x.merchant_id=i.merchant_id
    JOIN public.marketplace_integrations m ON m.id=x.integration_id AND m.merchant_id=x.merchant_id
    WHERE i.id=target AND i.preflight_claim_token=claim_token AND i.preflight_claim_deadline>opened_at
      AND i.duplicate_check_status='checking' AND m.platform='jumia' AND m.is_active
      AND m.connection_method='self_authorization' AND m.country_code COLLATE "C"='NG'
      AND m.shop_id COLLATE "C"=x.jumia_shop_id AND m.marketplace_key COLLATE "C"=x.business_client_code
    FOR SHARE OF m NOWAIT;
  IF NOT FOUND OR grant_id IS NULL THEN RAISE lock_not_available; END IF;
  -- The batch lock also excludes new FK-backed feeds/items while checking.
  SELECT x.merchant_id,x.integration_id,x.jumia_shop_id,x.business_client_code,x.country_code,
    x.created_at,x.request_fingerprint,x.total_items INTO b
    FROM public.jumia_product_export_batches x WHERE x.id=k AND x.status='preflight'
      AND x.country_code COLLATE "C"='NG' AND x.total_items BETWEEN 1 AND 2000 FOR UPDATE NOWAIT;
  IF NOT FOUND OR NOT jumia_pf.handoff_matches(k) OR NOT isfinite(b.created_at) OR b.created_at>opened_at THEN RAISE lock_not_available; END IF;
  IF EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id=k) THEN RAISE lock_not_available; END IF;
  SELECT a.rotation_version,a.token_expires_at INTO revision,lease FROM public.jumia_authorizations a
    WHERE a.id=grant_id AND a.merchant_id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND OR (revision>0 AND isfinite(lease) AND lease>opened_at) IS NOT TRUE THEN RAISE lock_not_available; END IF;

  SELECT e.epoch_id INTO epoch FROM jumia_pf.batch_connection_epoch x
    JOIN jumia_pf.connection_epoch e ON e.epoch_id=x.epoch_id
    WHERE x.batch_id=k AND NOT e.invalidated AND e.environment=env AND e.integration_id=b.integration_id
      AND e.merchant_id=b.merchant_id AND e.authorization_id=grant_id AND e.established_at<=b.created_at
      AND e.shop_id=b.jumia_shop_id AND e.business_client_code=b.business_client_code AND e.country_code=b.country_code
    FOR SHARE OF e NOWAIT;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  SELECT d.proof_receipt_id,d.proof_expires_at INTO receipt_id,receipt_expiry FROM jumia_pf.destination d
    WHERE d.batch_id=k AND d.acquired AND NOT d.invalidated AND d.environment=env
      AND d.authorization_id=grant_id FOR SHARE NOWAIT;
  IF NOT FOUND OR receipt_id IS NULL THEN RAISE lock_not_available; END IF;
  SELECT pr.scope,pr.observed_at INTO receipt_scope,observed_at FROM jumia_pf.proof_receipt pr
    WHERE pr.id=receipt_id AND pr.purpose='exact-shop-duplicate-preflight' AND pr.expires_at=receipt_expiry
      AND pr.observed_at>=b.created_at FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  PERFORM 1 FROM public.merchants WHERE id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;

  SELECT i.seller_sku,i.preflight_claim_deadline INTO seller_identity,deadline
    FROM public.jumia_product_export_batch_items i WHERE i.id=target AND i.batch_id=k AND i.merchant_id=b.merchant_id
      AND i.submission_status='queued' AND i.batch_feed_id IS NULL AND i.duplicate_check_status='checking'
      AND i.preflight_claim_token=claim_token AND i.preflight_claim_generation>0 FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  SELECT r.started,r.due INTO started_at,due_at FROM jumia_pf.reservation r
    WHERE r.item_id=target AND r.batch_id=k AND r.merchant_id=b.merchant_id AND r.environment=env
      AND r.shop=b.jumia_shop_id AND r.sku=seller_identity AND r.completed IS NULL FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_pf.snapshot(target) IS DISTINCT FROM p_claim THEN RAISE lock_not_available; END IF;

  -- Reconstruct only the hashed immutable *accepted* item facts. Do not
  -- re-read the product/variant/source graph or run a lifecycle lock helper.
  SELECT count(*),encode(sha256(convert_to(jsonb_agg(jsonb_build_array(i.id,i.source_product_id,i.source_variant_id,
    i.source_version,i.parent_sku,i.seller_sku,i.jumia_category_code) ORDER BY i.id)::text,'UTF8')),'hex')
    INTO item_count,source_digest FROM (
      SELECT id,source_product_id,source_variant_id,source_version,parent_sku,seller_sku,jumia_category_code
      FROM public.jumia_product_export_batch_items WHERE batch_id=k LIMIT 2001
    ) i;
  IF item_count<>b.total_items OR receipt_scope IS DISTINCT FROM jsonb_build_object(
    'batchId',k,'merchantId',b.merchant_id,'integrationId',b.integration_id,'authorizationId',grant_id,'epochId',epoch,
    'environment',env,'origin',CASE env WHEN 'production' THEN 'https://vendor-api.jumia.com'
      WHEN 'staging' THEN 'https://vendor-api-staging.jumia.com' END,
    'shopId',b.jumia_shop_id,'businessClientCode',b.business_client_code,'countryCode',b.country_code,
    'requestFingerprint',b.request_fingerprint,'sourceDigest',source_digest) THEN RAISE lock_not_available; END IF;

  -- An already acquired traversal does not re-use the receipt deadline. These
  -- fresh checks only permit an in-flight, live claim and current grant lease.
  checked_at:=clock_timestamp();
  IF checked_at<opened_at OR observed_at>checked_at OR lease<=checked_at
    OR (isfinite(deadline) AND deadline>checked_at AND isfinite(started_at)
      AND started_at<=checked_at AND started_at>checked_at-interval '48 hours' AND due_at<=checked_at) IS NOT TRUE
    OR private.merchant_has_marketplace_sync_v1(b.merchant_id,checked_at) IS NOT TRUE
    OR jumia_pf.claim_scope_claims() IS DISTINCT FROM c THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('epochId',epoch,'grantRevision',revision::text,'tokenExpiresAt',lease);
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION jumia_pf.scheduler_claim_credential_scope(
  p_claim jsonb,p_env text,p_claim_token uuid,p_epoch uuid,p_revision bigint,p_opened_at timestamptz)
RETURNS TABLE(merchant_id uuid, authorization_id uuid, token_expiry timestamptz, scope_expiry timestamptz)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  item_key uuid; batch_key uuid; grant_id uuid; b record; lease timestamptz;
  receipt_id uuid; receipt_expiry timestamptz; receipt_scope jsonb; observed_at timestamptz;
  deadline timestamptz; seller_identity text; started_at timestamptz; due_at timestamptz; checked_at timestamptz;
  item_count bigint; source_digest text;
BEGIN
  IF pg_catalog.jsonb_typeof(p_claim) IS DISTINCT FROM 'object' OR pg_catalog.octet_length(p_claim::text)>524288
    OR ((p_claim->>'itemId') COLLATE "C" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') IS NOT TRUE
    OR (p_claim->>'environment') COLLATE "C" IS DISTINCT FROM p_env
    OR (p_claim->>'claimToken') COLLATE "C" IS DISTINCT FROM p_claim_token::text THEN RETURN; END IF;
  item_key:=(p_claim->>'itemId')::uuid;

  -- Keep the relative lock order and immutable accepted proof checks of
  -- 20261203100000. That public metadata RPC and its role are not extended.
  -- The item ID is a locator, never authority independent of the live token.
  SELECT x.id,m.jumia_authorization_id INTO batch_key,grant_id
    FROM public.jumia_product_export_batch_items i
    JOIN public.jumia_product_export_batches x ON x.id=i.batch_id AND x.merchant_id=i.merchant_id
    JOIN public.marketplace_integrations m ON m.id=x.integration_id AND m.merchant_id=x.merchant_id
    WHERE i.id=item_key AND i.preflight_claim_token=p_claim_token AND i.preflight_claim_deadline>p_opened_at
      AND i.duplicate_check_status='checking' AND m.platform='jumia' AND m.is_active
      AND m.connection_method='self_authorization' AND m.country_code COLLATE "C"='NG'
      AND m.shop_id COLLATE "C"=x.jumia_shop_id AND m.marketplace_key COLLATE "C"=x.business_client_code
    FOR SHARE OF m NOWAIT;
  IF NOT FOUND OR grant_id IS NULL THEN RETURN; END IF;
  SELECT x.merchant_id,x.integration_id,x.jumia_shop_id,x.business_client_code,x.country_code,
    x.created_at,x.request_fingerprint,x.total_items INTO b
    FROM public.jumia_product_export_batches x WHERE x.id=batch_key AND x.status='preflight'
      AND x.country_code COLLATE "C"='NG' AND x.total_items BETWEEN 1 AND 2000 FOR UPDATE NOWAIT;
  IF NOT FOUND OR NOT jumia_pf.handoff_matches(batch_key) OR NOT pg_catalog.isfinite(b.created_at) OR b.created_at>p_opened_at THEN RETURN; END IF;
  IF EXISTS (SELECT FROM public.jumia_product_export_batch_feeds x WHERE x.batch_id=batch_key) THEN RETURN; END IF;
  SELECT a.token_expires_at INTO lease FROM public.jumia_authorizations a
    WHERE a.id=grant_id AND a.merchant_id=b.merchant_id AND a.rotation_version=p_revision FOR SHARE NOWAIT;
  IF NOT FOUND OR (pg_catalog.isfinite(lease) AND lease>p_opened_at) IS NOT TRUE THEN RETURN; END IF;

  PERFORM 1 FROM jumia_pf.batch_connection_epoch x JOIN jumia_pf.connection_epoch e ON e.epoch_id=x.epoch_id
    WHERE x.batch_id=batch_key AND e.epoch_id=p_epoch AND NOT e.invalidated AND e.environment=p_env
      AND e.integration_id=b.integration_id AND e.merchant_id=b.merchant_id AND e.authorization_id=grant_id
      AND e.established_at<=b.created_at AND e.shop_id=b.jumia_shop_id AND e.business_client_code=b.business_client_code
      AND e.country_code=b.country_code FOR SHARE OF e NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT d.proof_receipt_id,d.proof_expires_at INTO receipt_id,receipt_expiry FROM jumia_pf.destination d
    WHERE d.batch_id=batch_key AND d.acquired AND NOT d.invalidated AND d.environment=p_env
      AND d.authorization_id=grant_id FOR SHARE NOWAIT;
  IF NOT FOUND OR receipt_id IS NULL THEN RETURN; END IF;
  SELECT pr.scope,pr.observed_at INTO receipt_scope,observed_at FROM jumia_pf.proof_receipt pr
    WHERE pr.id=receipt_id AND pr.purpose='exact-shop-duplicate-preflight' AND pr.expires_at=receipt_expiry
      AND pr.observed_at>=b.created_at FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.merchants WHERE id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT i.seller_sku,i.preflight_claim_deadline INTO seller_identity,deadline
    FROM public.jumia_product_export_batch_items i WHERE i.id=item_key AND i.batch_id=batch_key AND i.merchant_id=b.merchant_id
      AND i.submission_status='queued' AND i.batch_feed_id IS NULL AND i.duplicate_check_status='checking'
      AND i.preflight_claim_token=p_claim_token AND i.preflight_claim_generation>0 FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT r.started,r.due INTO started_at,due_at FROM jumia_pf.reservation r
    WHERE r.item_id=item_key AND r.batch_id=batch_key AND r.merchant_id=b.merchant_id AND r.environment=p_env
      AND r.shop=b.jumia_shop_id AND r.sku=seller_identity AND r.completed IS NULL FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_pf.snapshot(item_key) IS DISTINCT FROM p_claim THEN RETURN; END IF;

  SELECT pg_catalog.count(*),pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_array(i.id,i.source_product_id,i.source_variant_id,i.source_version,i.parent_sku,i.seller_sku,
    i.jumia_category_code) ORDER BY i.id)::text,'UTF8')),'hex') INTO item_count,source_digest
    FROM (SELECT x.id,x.source_product_id,x.source_variant_id,x.source_version,x.parent_sku,x.seller_sku,x.jumia_category_code
      FROM public.jumia_product_export_batch_items x WHERE x.batch_id=batch_key LIMIT 2001) i;
  IF item_count<>b.total_items OR receipt_scope IS DISTINCT FROM pg_catalog.jsonb_build_object(
    'batchId',batch_key,'merchantId',b.merchant_id,'integrationId',b.integration_id,'authorizationId',grant_id,'epochId',p_epoch,
    'environment',p_env,'origin',CASE p_env WHEN 'production' THEN 'https://vendor-api.jumia.com'
      WHEN 'staging' THEN 'https://vendor-api-staging.jumia.com' END,
    'shopId',b.jumia_shop_id,'businessClientCode',b.business_client_code,'countryCode',b.country_code,
    'requestFingerprint',b.request_fingerprint,'sourceDigest',source_digest) THEN RETURN; END IF;

  checked_at:=pg_catalog.clock_timestamp();
  IF checked_at<p_opened_at OR observed_at>checked_at OR (pg_catalog.isfinite(started_at)
    AND started_at<=checked_at AND started_at>checked_at-interval '48 hours' AND due_at<=checked_at
    AND pg_catalog.isfinite(deadline) AND deadline>checked_at AND lease>checked_at) IS NOT TRUE THEN RETURN; END IF;
  -- After acquisition, the old observation deadline is not the traversal's lease.
  RETURN QUERY SELECT b.merchant_id,grant_id,lease,LEAST(deadline,started_at+interval '48 hours');
END $$;

COMMIT;
