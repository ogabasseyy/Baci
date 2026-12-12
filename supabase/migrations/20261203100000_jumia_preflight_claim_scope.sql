-- Metadata only. This purpose cannot claim, finish, or read a credential.
CREATE FUNCTION jumia_pf.claim_scope_claims() RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c jsonb; t numeric:=extract(epoch FROM clock_timestamp());
BEGIN
  c:=current_setting('request.jwt.claims',true)::jsonb;
  IF (session_user='authenticator' AND current_setting('role')='jumia_preflight_worker'
    AND (c->>'role') COLLATE "C"='jumia_preflight_worker' AND (c->>'aud') COLLATE "C"='authenticated'
    AND (c->>'jumia_preflight_context') COLLATE "C"='resolve-claim-scope'
    AND (c->>'jumia_preflight_environment') COLLATE "C" IN ('production','staging')
    AND (c->>'jumia_preflight_claim_token') COLLATE "C" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    AND (c->>'jti') COLLATE "C" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    AND jsonb_typeof(c->'iat')='number' AND jsonb_typeof(c->'exp')='number'
    AND (c->>'iat') COLLATE "C" ~ '^[0-9]{1,11}$' AND (c->>'exp') COLLATE "C" ~ '^[0-9]{1,11}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t
    AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15) IS TRUE THEN RETURN c; END IF;
  RETURN NULL;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;

CREATE FUNCTION public.resolve_jumia_preflight_claim_scope(p_claim jsonb) RETURNS jsonb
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
  IF NOT FOUND OR NOT isfinite(b.created_at) OR b.created_at>opened_at THEN RAISE lock_not_available; END IF;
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

REVOKE ALL ON FUNCTION jumia_pf.claim_scope_claims(), public.resolve_jumia_preflight_claim_scope(jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator,
    jumia_preflight_worker, jumia_quota_reserver, jumia_credential_loader, jumia_preflight_proof_writer;
GRANT EXECUTE ON FUNCTION public.resolve_jumia_preflight_claim_scope(jsonb) TO jumia_preflight_worker;
