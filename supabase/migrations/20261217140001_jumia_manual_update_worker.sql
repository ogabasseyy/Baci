-- Dormant owner-private worker operations. No login, grants, scheduler,
-- direct HTTP writer, completion RPC, or user-provided observations.
BEGIN;

-- This narrow projection is also the source digest. Matching IDs alone
-- cannot authorize a changed value, rebinding SKU, or edited source variant.
CREATE FUNCTION jumia_create_private.manual_price_projection(q public.jumia_product_update_requests)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT jsonb_build_object('productId',p.id,'variantId',v.id,'sellerSku',q.seller_sku,
    'value',CASE WHEN v.id IS NOT NULL THEN coalesce(v.price_override,p.price) ELSE p.price END)
  FROM public.products p
  LEFT JOIN public.product_variants v ON v.id=q.source_variant_id AND v.product_id=p.id
    AND v.merchant_id=p.merchant_id AND NOT v.is_inventory_anchor
  WHERE p.id=q.source_product_id AND p.merchant_id=q.merchant_id AND p.status='active'
    AND (
      (q.source_variant_id IS NULL AND p.has_variants IS FALSE AND p.sku COLLATE "C"=q.seller_sku
        AND NOT EXISTS (SELECT FROM public.product_variants x WHERE x.product_id=p.id AND NOT x.is_inventory_anchor))
      OR (q.source_variant_id IS NOT NULL AND p.has_variants IS TRUE AND v.sku COLLATE "C"=q.seller_sku)
    )
    AND NOT EXISTS (SELECT FROM public.product_variants x WHERE x.product_id=p.id AND NOT x.is_inventory_anchor
      AND x.id IS DISTINCT FROM v.id AND x.sku COLLATE "C"=q.seller_sku)
    AND coalesce(v.price_override,p.price) BETWEEN 0.01 AND 99999999.99
    AND coalesce(v.price_override,p.price)=round(coalesce(v.price_override,p.price),2)
$$;

CREATE FUNCTION jumia_create_private.manual_price_preparation(p_request uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT jsonb_build_object('requestId',q.id,'operation','price','sourceDigest',
    encode(sha256(convert_to(src.projection::text,'UTF8')),'hex'),'value',src.projection->'value',
    'environment',q.environment,'shopId',q.shop_id,'sellerSku',q.seller_sku,'parentSku',q.parent_sku,
    'variation',q.variation,'businessClientCode',q.business_client_code,'countryCode',q.country_code,
    'productId',q.provider_product_id,'variationId',q.provider_variation_id)
  FROM public.jumia_product_update_requests q
  CROSS JOIN LATERAL (SELECT jumia_create_private.manual_price_projection(q) AS projection) src
  CROSS JOIN LATERAL jumia_create_private.manual_update_listing(q.merchant_id,q.integration_id,q.mapping_id) l
  WHERE q.id=p_request AND q.operation='price' AND q.status='queued' AND q.attempt_token IS NULL
    AND src.projection IS NOT NULL
    AND ROW(l.batch_id,l.item_id,l.product_id,l.variant_id,l.environment,l.shop,l.seller_sku,l.parent_sku,
      l.variation,l.business_client,l.country,l.provider_product_id,l.provider_variation_id)
      IS NOT DISTINCT FROM
    ROW(q.batch_id,q.batch_item_id,q.source_product_id,q.source_variant_id,q.environment,q.shop_id,q.seller_sku,q.parent_sku,
      q.variation,q.business_client_code,q.country_code,q.provider_product_id,q.provider_variation_id)
$$;

-- For a future proven adapter only: caller must have obtained fresh exact
-- QC/destination and operation-scope evidence before entering this boundary.
-- SQL independently rechecks the prepared projection, R4 receipt, original
-- reservation and entitlement. There is no executable runtime composition.
-- A durable attempt is unknown from its very first committed state. Lost
-- COMMIT or any lost provider response cannot be retried as a fresh write.
CREATE FUNCTION jumia_create_private.commit_manual_price_attempt(
  p_prepared jsonb,p_observed_at timestamptz,p_dispatch_before timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  q public.jumia_product_update_requests;
  l record;
  v_request uuid;
  v_t timestamptz;
  v_attempt uuid;
  v_token_until timestamptz;
  v_allowed_until timestamptz;
  v_epoch bigint;
BEGIN
  IF jumia_create_private.manual_price_dispatch_ready() IS NOT TRUE
    OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR jsonb_typeof(p_prepared)<>'object' OR octet_length(p_prepared::text)>8192
    OR NOT isfinite(p_observed_at) OR NOT isfinite(p_dispatch_before) THEN RETURN NULL; END IF;
  v_request:=(p_prepared->>'requestId')::uuid;
  SELECT * INTO q FROM public.jumia_product_update_requests WHERE id=v_request;
  IF NOT FOUND OR q.status<>'queued' OR q.operation<>'price' THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.marketplace_integrations x WHERE x.id=q.integration_id AND x.merchant_id=q.merchant_id
    AND x.platform='jumia' AND x.is_active FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- R4 starts with integration then batch; retain that order when pinning
  -- receipt authority. No remote operation happens in this transaction.
  PERFORM 1 FROM public.jumia_product_export_batches WHERE id=q.batch_id FOR SHARE NOWAIT;
  SELECT g.token_expires_at INTO v_token_until FROM public.jumia_authorizations g JOIN public.marketplace_integrations x
    ON x.jumia_authorization_id=g.id AND g.merchant_id=q.merchant_id
    WHERE x.id=q.integration_id AND isfinite(g.token_expires_at) AND g.token_expires_at>clock_timestamp()
    FOR SHARE OF g NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.batch_connection_epoch z JOIN jumia_pf.connection_epoch k ON k.epoch_id=z.epoch_id
    WHERE z.batch_id=q.batch_id AND NOT k.invalidated FOR SHARE OF z,k NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.destination d WHERE d.batch_id=q.batch_id AND d.acquired AND NOT d.invalidated FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_create_private.manual_update_listing(q.merchant_id,q.integration_id,q.mapping_id);
  IF NOT FOUND OR jumia_create_private.lock_create_receipt_key(l.environment,l.creation_feed_id) IS NOT TRUE
    THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_create_private.create_settlement s WHERE s.attempt_id=l.creation_attempt_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants WHERE id=q.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.products WHERE id=q.source_product_id AND merchant_id=q.merchant_id FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.product_variants WHERE product_id=q.source_product_id ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.jumia_product_export_batch_items WHERE id=q.batch_item_id FOR SHARE NOWAIT;
  PERFORM 1 FROM jumia_pf.reservation WHERE item_id=q.batch_item_id FOR SHARE NOWAIT;
  -- As in R4, a previously absent shop/SKU alias has no row to lock.
  LOCK TABLE public.jumia_product_mappings IN SHARE MODE NOWAIT;
  SELECT * INTO q FROM public.jumia_product_update_requests WHERE id=v_request FOR UPDATE NOWAIT;
  IF q.status<>'queued' OR q.attempt_token IS NOT NULL OR q.mapping_id IS NULL
    OR p_prepared IS DISTINCT FROM jumia_create_private.manual_price_preparation(v_request) THEN RETURN NULL; END IF;
  v_t:=clock_timestamp();
  v_epoch:=floor(extract(epoch FROM v_t));
  v_allowed_until:=least(p_dispatch_before,p_observed_at+interval '15 seconds',to_timestamp(v_epoch+15),v_token_until);
  IF v_t<p_observed_at OR v_t>=v_allowed_until
    OR private.merchant_has_marketplace_sync_v1(q.merchant_id,v_t) IS NOT TRUE THEN RETURN NULL; END IF;
  v_attempt:=gen_random_uuid();
  IF jumia_quota_private.take_slot(v_attempt,v_epoch,v_epoch+15) IS NOT TRUE THEN RETURN NULL; END IF;
  UPDATE public.jumia_product_update_requests SET status='submission_unknown',attempt_token=v_attempt,
    attempt_xid=pg_current_xact_id(),first_attempted_at=v_t,dispatch_before=v_allowed_until,updated_at=v_t,
    source_digest=p_prepared->>'sourceDigest',canonical_value=(p_prepared->>'value')::numeric
    WHERE id=v_request;
  IF clock_timestamp()>=v_allowed_until OR clock_timestamp()<v_t THEN RAISE lock_not_available; END IF;
  RETURN p_prepared||jsonb_build_object('attemptId',v_attempt,
    'dispatchBefore',floor(extract(epoch FROM v_allowed_until)*1000)::bigint);
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

-- Attach the response to this exact committed attempt only. No guessed ID,
-- catalog match, missing feed or read failure can release the exclusion.
-- Deliberately no automated terminal release until reconciliation is proven.
CREATE FUNCTION jumia_create_private.record_manual_price_receipt(p_request uuid,p_attempt uuid,p_feed uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE q public.jumia_product_update_requests;
BEGIN
  SELECT * INTO q FROM public.jumia_product_update_requests WHERE id=p_request AND operation='price'
    AND attempt_token=p_attempt FOR UPDATE NOWAIT;
  IF NOT FOUND OR p_attempt=p_feed OR pg_xact_status(q.attempt_xid) IS DISTINCT FROM 'committed'
    OR p_feed IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
  THEN RETURN false; END IF;
  IF q.feed_id IS NOT NULL THEN RETURN q.feed_id=p_feed; END IF;
  IF q.status<>'submission_unknown'
    OR jumia_create_private.lock_create_receipt_key(q.environment,p_feed) IS NOT TRUE THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM jumia_create_private.create_receipt c
    WHERE c.environment=q.environment AND c.feed_id=p_feed) THEN RETURN false; END IF;
  UPDATE public.jumia_product_update_requests SET status='processing',feed_id=p_feed,updated_at=clock_timestamp()
    WHERE id=p_request;
  RETURN true;
EXCEPTION WHEN unique_violation OR lock_not_available THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION jumia_create_private.manual_price_projection(public.jumia_product_update_requests),
  jumia_create_private.manual_price_preparation(uuid),jumia_create_private.commit_manual_price_attempt(jsonb,timestamptz,timestamptz),
  jumia_create_private.record_manual_price_receipt(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,
    jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,jumia_preflight_proof_writer;
COMMIT;
