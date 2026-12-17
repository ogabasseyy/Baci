BEGIN;
CREATE FUNCTION jumia_create_private.lock_create_categories(p_source_category uuid,p_product_ids uuid[],p_discovered uuid[])
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE locked_count integer; frozen uuid[];
BEGIN
  -- Called under the product row locks. Keep the R3 category -> membership
  -- order. A category_id-only membership update need not lock the product.
  PERFORM 1 FROM public.categories WHERE id=ANY(p_discovered) ORDER BY id FOR UPDATE NOWAIT;
  GET DIAGNOSTICS locked_count=ROW_COUNT;
  IF locked_count<>cardinality(p_discovered) THEN RETURN false; END IF;
  PERFORM 1 FROM public.product_categories WHERE product_id=ANY(p_product_ids)
    ORDER BY product_id,category_id,id FOR UPDATE NOWAIT;
  -- READ COMMITTED gives this statement a fresh snapshot after locking every
  -- membership; reject drift rather than allowing an unlocked category into
  -- the later canonical source hash (even if the accepted hash is restored).
  frozen:=ARRAY(SELECT c.id FROM (
    SELECT p_source_category AS id
    UNION SELECT category_id FROM public.products WHERE id=ANY(p_product_ids)
    UNION SELECT category_id FROM public.product_categories WHERE product_id=ANY(p_product_ids)
  ) c WHERE c.id IS NOT NULL ORDER BY c.id);
  RETURN frozen IS NOT DISTINCT FROM p_discovered;
END $$;

-- Separate from the R3 acquisition helper, which forbids feed rows and
-- deliberately lets a traversal continue after its proof has expired.
CREATE FUNCTION jumia_create_private.lock_create_authority(p_batch uuid,p_proof uuid,p_finalize boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  b public.jumia_product_export_batches%ROWTYPE;
  e jumia_pf.connection_epoch%ROWTYPE;
  d jumia_pf.destination%ROWTYPE;
  p jumia_pf.proof_receipt%ROWTYPE;
  grant_id uuid; revision bigint; grant_until timestamptz; checked timestamptz; expires_ms bigint;
  ids uuid[]; discovered_categories uuid[]; item_count bigint; source_hash text; exact_proof jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed'
    OR current_setting('transaction_read_only')<>'off' THEN RETURN NULL; END IF;
  -- R2 controls and R3 both start integration -> batch -> ordered feeds.
  SELECT m.jumia_authorization_id INTO grant_id FROM public.marketplace_integrations m
    JOIN public.jumia_product_export_batches x ON x.integration_id=m.id AND x.merchant_id=m.merchant_id
    WHERE x.id=p_batch AND m.platform='jumia' AND m.is_active AND m.connection_method='self_authorization'
      AND m.shop_id COLLATE "C"=x.jumia_shop_id COLLATE "C" AND m.marketplace_key COLLATE "C"=x.business_client_code COLLATE "C"
      AND m.country_code='NG' FOR UPDATE OF m NOWAIT;
  IF grant_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO b FROM public.jumia_product_export_batches WHERE id=p_batch AND cancelled_items=0
    AND total_items BETWEEN 1 AND 2000 AND ((p_finalize AND status='preflight')
      OR (NOT p_finalize AND status IN ('queued','submission_unknown','in_progress'))) FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds WHERE batch_id=p_batch ORDER BY id FOR UPDATE NOWAIT;
  IF FOUND=p_finalize THEN RETURN NULL; END IF;

  SELECT a.rotation_version,a.token_expires_at INTO revision,grant_until FROM public.jumia_authorizations a
    WHERE a.id=grant_id AND a.merchant_id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND OR (revision>0 AND isfinite(grant_until) AND grant_until>clock_timestamp()) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT ep.* INTO e FROM jumia_pf.batch_connection_epoch anchor
    JOIN jumia_pf.connection_epoch ep ON ep.epoch_id=anchor.epoch_id
    WHERE anchor.batch_id=p_batch AND NOT ep.invalidated AND ep.integration_id=b.integration_id
      AND ep.merchant_id=b.merchant_id AND ep.authorization_id=grant_id AND ep.shop_id=b.jumia_shop_id
      AND ep.business_client_code=b.business_client_code AND ep.country_code=b.country_code
      AND ep.established_at<=b.created_at FOR SHARE OF ep NOWAIT;
  IF NOT FOUND OR e.shop_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR NOT jumia_pf.observation_identity_valid(e.business_client_code) THEN RETURN NULL; END IF;
  SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=p_batch AND acquired AND NOT invalidated
    AND authorization_id=grant_id AND environment=e.environment AND proof_receipt_id=p_proof
    AND proof_expires_at>clock_timestamp() FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO p FROM jumia_pf.proof_receipt WHERE id=p_proof AND purpose='exact-shop-duplicate-preflight'
    AND observed_at>=b.created_at AND observed_at<=clock_timestamp() AND expires_at=d.proof_expires_at;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- An anchored stamp today is issued only from this recorded observation;
  -- its exact time window and scope associate it with the measured revision.
  IF NOT EXISTS (SELECT FROM jumia_pf.shops_observation o WHERE o.kind='accepted-proof' AND o.target_id=p_batch
    AND o.state='recorded' AND o.integration_id=b.integration_id AND o.authorization_id=grant_id
    AND o.environment=e.environment AND o.scope=p.scope AND o.grant_revision=revision
    AND o.opened_at=p.observed_at AND o.expires_at=p.expires_at) THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants WHERE id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND OR private.merchant_has_marketplace_sync_v1(b.merchant_id,clock_timestamp()) IS NOT TRUE THEN RETURN NULL; END IF;

  SELECT array_agg(DISTINCT source_product_id),count(*) INTO ids,item_count
    FROM (SELECT source_product_id FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch LIMIT 2001) q;
  IF item_count<>b.total_items OR cardinality(ids)>500 THEN RETURN NULL; END IF;
  -- Product row locks also fence FK child inserts. Keep lock order in step
  -- with R3, and fail closed if an editor/delete already holds any source row.
  PERFORM 1 FROM public.products WHERE id=ANY(ids) ORDER BY id FOR UPDATE NOWAIT;
  IF (SELECT count(*) FROM public.products WHERE id=ANY(ids) AND merchant_id=b.merchant_id)<>cardinality(ids)
    THEN RETURN NULL; END IF;
  discovered_categories:=ARRAY(SELECT c.id FROM (
    SELECT b.source_category_id AS id
    UNION SELECT category_id FROM public.products WHERE id=ANY(ids)
    UNION SELECT category_id FROM public.product_categories WHERE product_id=ANY(ids)
  ) c WHERE c.id IS NOT NULL ORDER BY c.id);
  IF jumia_create_private.lock_create_categories(b.source_category_id,ids,discovered_categories) IS NOT TRUE
  THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.product_variants WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_feed_images WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM jumia_pf.reservation WHERE batch_id=p_batch ORDER BY environment,shop,sku FOR UPDATE NOWAIT;
  -- Shop/SKU aliases are not tenant-constrained in the legacy mapping table.
  -- A NOWAIT shared relation lock fences a previously absent alias, including
  -- inserts from another tenant; no remote work may run with this lock held.
  LOCK TABLE public.jumia_product_mappings IN SHARE MODE NOWAIT;
  checked:=clock_timestamp();
  IF NOT jumia_pf.source_variant_scope_valid(b.merchant_id,ids) OR NOT EXISTS (
    SELECT FROM public.categories WHERE id=b.source_category_id AND merchant_id=b.merchant_id
      AND is_active AND lower(btrim(name))='gaming') THEN RETURN NULL; END IF;

  IF EXISTS (
    WITH live_source AS MATERIALIZED (
      SELECT pv.id,pv.sku,pv.has_variants,private.jumia_product_export_source_version_v1(b.merchant_id,pv.id) AS version,
        (SELECT v.sku FROM public.product_variants v WHERE v.product_id=pv.id AND NOT v.is_inventory_anchor
          ORDER BY v.id LIMIT 1) AS first_sku
      FROM public.products pv WHERE pv.id=ANY(ids) AND pv.merchant_id=b.merchant_id
        AND (pv.category_id=b.source_category_id OR EXISTS (SELECT FROM public.product_categories pc
          WHERE pc.product_id=pv.id AND pc.category_id=b.source_category_id))
    )
    SELECT FROM public.jumia_product_export_batch_items i LEFT JOIN live_source s ON s.id=i.product_id
    LEFT JOIN public.product_variants v ON v.id=i.variant_id AND v.product_id=s.id
      AND v.merchant_id=b.merchant_id AND NOT v.is_inventory_anchor
    LEFT JOIN jumia_pf.reservation r ON r.item_id=i.id AND r.batch_id=i.batch_id AND r.merchant_id=i.merchant_id
      AND r.sku=i.seller_sku COLLATE "C" AND r.shop=e.shop_id AND r.environment=e.environment
    WHERE i.batch_id=p_batch AND (
      i.merchant_id<>b.merchant_id OR i.mapping_intent<>'{}'::jsonb OR i.source_product_id IS DISTINCT FROM s.id
      OR i.source_version COLLATE "C" IS DISTINCT FROM s.version COLLATE "C"
      OR i.source_variant_id IS DISTINCT FROM v.id OR i.variant_id IS DISTINCT FROM v.id
      OR s.has_variants IS DISTINCT FROM (v.id IS NOT NULL) OR (v.id IS NULL AND s.first_sku IS NOT NULL)
      OR i.seller_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN s.sku ELSE v.sku END) COLLATE "C"
      OR i.parent_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN s.sku ELSE s.first_sku END) COLLATE "C"
      OR (p_finalize AND (i.submission_status<>'queued' OR i.batch_feed_id IS NOT NULL))
      OR (NOT p_finalize AND (i.submission_status='cancelled' OR i.batch_feed_id IS NULL))
      OR (i.submission_status='queued' AND (
        i.duplicate_check_status<>'not_found' OR i.preflight_claim_generation<=0
        OR i.preflight_claim_token IS NOT NULL OR i.preflight_claim_deadline IS NOT NULL
        OR (r.started>=p.observed_at AND r.completed>=r.started AND r.completed<=checked) IS NOT TRUE
        OR EXISTS (SELECT FROM public.jumia_product_mappings m WHERE m.jumia_shop_id COLLATE "C"=e.shop_id
          AND (nullif(btrim(m.jumia_seller_sku),'') IS NULL OR m.jumia_seller_sku COLLATE "C"=i.seller_sku COLLATE "C"
            OR m.jumia_sku COLLATE "C"=i.seller_sku COLLATE "C"))))
    )
  ) THEN RETURN NULL; END IF;
  -- Recompute both independent R2/R3 hashes using their precise legacy encoding.
  IF b.request_fingerprint COLLATE "C"<>encode(sha256(convert_to(b.request_contract::text,'UTF8')),'hex') THEN RETURN NULL; END IF;
  SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(i.id,i.source_product_id,i.source_variant_id,
    i.source_version,i.parent_sku,i.seller_sku,i.jumia_category_code) ORDER BY i.id)::text,'UTF8')),'hex')
    INTO source_hash FROM public.jumia_product_export_batch_items i WHERE i.batch_id=p_batch;
  exact_proof:=jsonb_build_object('batchId',p_batch,'epochId',e.epoch_id,'merchantId',b.merchant_id,
    'integrationId',b.integration_id,'authorizationId',grant_id,'environment',e.environment,
    'origin',CASE e.environment WHEN 'production' THEN 'https://vendor-api.jumia.com'
      WHEN 'staging' THEN 'https://vendor-api-staging.jumia.com' END,
    'shopId',e.shop_id,'businessClientCode',e.business_client_code,'countryCode',e.country_code,
    'requestFingerprint',b.request_fingerprint,'sourceDigest',source_hash);
  expires_ms:=floor(extract(epoch FROM least(p.expires_at,grant_until))*1000);
  IF p.scope IS DISTINCT FROM exact_proof OR clock_timestamp()<checked
    OR extract(epoch FROM clock_timestamp())*1000>=expires_ms THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('scope',(exact_proof-ARRAY['batchId','epochId','origin','requestFingerprint','sourceDigest'])
    ||jsonb_build_object('grantRevision',revision::text,'localCurrency','NGN'),'batchId',p_batch,'epochId',e.epoch_id,
    'proofId',p_proof,'requestFingerprint',b.request_fingerprint,'sourceDigest',source_hash,'expiresAt',expires_ms);
END $$;
REVOKE ALL ON FUNCTION jumia_create_private.lock_create_categories(uuid,uuid[],uuid[]),
  jumia_create_private.lock_create_authority(uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_preflight_worker,jumia_preflight_proof_writer;
COMMIT;
