BEGIN;

-- Rebuild the R7 review from accepted item identities, not mutable selection
-- membership or caller-supplied JSON. Selection expiry does not undo consent.
-- No backfill: only the authenticated handoff inserts a protected binding.
CREATE FUNCTION jumia_pf.expected_handoff(k uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  WITH items AS MATERIALIZED (
    SELECT i.* FROM public.jumia_product_export_batch_items i WHERE i.batch_id=k LIMIT 2001
  ), products AS (
    SELECT DISTINCT source_product_id,source_version FROM items
  ), exact AS (
    SELECT b.selection_id,b.integration_id,b.source_category_id,b.jumia_shop_id,b.country_code,
      min(i.jumia_category_code COLLATE "C") AS category,
      jsonb_build_object('merchantId',b.merchant_id,'integrationId',b.integration_id,
        'selectionId',b.selection_id,'sourceCategoryId',b.source_category_id,
        'businessClientCode',b.business_client_code,
        'productIds',(SELECT jsonb_agg(source_product_id ORDER BY source_product_id) FROM products),
        'sourceVersions',(SELECT jsonb_agg(jsonb_build_object('productId',source_product_id,
          'sourceVersion',source_version) ORDER BY source_product_id) FROM products),
        'items',jsonb_agg(jsonb_build_object('productId',i.source_product_id,
          'variantId',i.source_variant_id,'parentSku',i.parent_sku,'sellerSku',i.seller_sku,
          'jumiaCategoryCode',i.jumia_category_code,'mappingIntent',i.mapping_intent)
          ORDER BY i.source_product_id::text,i.source_variant_id::text)) AS intent
    FROM public.jumia_product_export_batches b JOIN items i ON i.batch_id=b.id
    WHERE b.id=k AND b.total_items BETWEEN 1 AND 2000
    GROUP BY b.id
    HAVING count(*)=b.total_items AND count(DISTINCT i.jumia_category_code COLLATE "C")=1
      AND bool_and(i.merchant_id=b.merchant_id)
  )
  SELECT jsonb_build_object('selectionId',selection_id,'integrationId',integration_id,
    'sourceCategoryId',source_category_id,'jumiaCategoryCode',category,
    'digest','jumia-exact-batch-v1:' || encode(sha256(convert_to(jsonb_build_array(
      jumia_shop_id,country_code,category,intent)::text,'UTF8')),'hex'))
  FROM exact
$$;

CREATE FUNCTION jumia_pf.handoff_matches(k uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM private.jumia_verified_batch_handoffs_v1 h
    JOIN public.jumia_product_export_batches b ON b.id=h.batch_id
    WHERE h.batch_id=k AND h.shop_id COLLATE "C"=b.jumia_shop_id COLLATE "C"
      AND h.confirmation=jumia_pf.expected_handoff(k))
$$;

-- An inventory anchor is not sellable. A true variant flag with no
-- sellable rows is valid only for the exact singleton anchor shape.
CREATE FUNCTION jumia_pf.family_matches(p_product uuid,p_variant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM public.products p
    LEFT JOIN public.product_variants v ON v.product_id=p.id
    WHERE p.id=p_product AND p.has_variants IS NOT NULL
    GROUP BY p.id
    HAVING coalesce(array_agg(v.id) FILTER (WHERE v.is_inventory_anchor),'{}'::uuid[])
      =CASE WHEN p.inventory_anchor_variant_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p.inventory_anchor_variant_id] END
    AND CASE WHEN p_variant IS NULL THEN
      count(v.id) FILTER (WHERE v.is_inventory_anchor IS NOT TRUE)=0
      AND (NOT p.has_variants OR p.inventory_anchor_variant_id IS NOT NULL)
    ELSE p.has_variants AND bool_or(v.id=p_variant AND NOT v.is_inventory_anchor) END)
$$;
REVOKE ALL ON FUNCTION jumia_pf.expected_handoff(uuid), jumia_pf.handoff_matches(uuid),
  jumia_pf.family_matches(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_quota_reserver,jumia_credential_loader;

CREATE OR REPLACE FUNCTION jumia_pf.proof_scope(p_batch uuid,p_environment text) RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  b public.jumia_product_export_batches%ROWTYPE;
  e jumia_pf.connection_epoch%ROWTYPE;
  grant_id uuid;
  ids uuid[];
  item_count bigint;
  source_digest text;
BEGIN
  SELECT m.jumia_authorization_id INTO grant_id FROM public.marketplace_integrations m
    JOIN public.jumia_product_export_batches x ON x.integration_id=m.id AND x.merchant_id=m.merchant_id
    WHERE x.id=p_batch AND m.platform='jumia' AND m.is_active AND m.connection_method='self_authorization'
      AND m.shop_id COLLATE "C"=x.jumia_shop_id AND m.marketplace_key COLLATE "C"=x.business_client_code
      AND m.country_code='NG' FOR UPDATE OF m NOWAIT;
  IF grant_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO b FROM public.jumia_product_export_batches WHERE id=p_batch AND status='preflight'
    AND cancelled_items=0 AND total_items BETWEEN 1 AND 2000 FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds WHERE batch_id=p_batch ORDER BY id FOR UPDATE NOWAIT;
  IF FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_authorizations WHERE id=grant_id AND merchant_id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO e FROM jumia_pf.connection_epoch WHERE NOT invalidated
    AND integration_id=b.integration_id AND merchant_id=b.merchant_id AND authorization_id=grant_id
    AND environment=p_environment AND shop_id=b.jumia_shop_id AND business_client_code=b.business_client_code
    AND country_code=b.country_code AND established_at<=b.created_at FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.destination WHERE batch_id=p_batch FOR UPDATE NOWAIT;
  IF EXISTS (SELECT FROM jumia_pf.destination WHERE batch_id=p_batch AND (acquired OR invalidated)) THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants WHERE id=b.merchant_id FOR SHARE NOWAIT;

  SELECT array_agg(DISTINCT source_product_id),count(*) INTO ids,item_count
    FROM (SELECT source_product_id FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch LIMIT 2001) bounded;
  IF item_count<>b.total_items THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.products WHERE id=ANY(ids) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.categories WHERE id=b.source_category_id OR id IN (
    SELECT category_id FROM public.products WHERE id=ANY(ids)
    UNION SELECT category_id FROM public.product_categories WHERE product_id=ANY(ids))
    ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_categories WHERE product_id=ANY(ids)
    ORDER BY product_id,category_id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_variants WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_feed_images WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.jumia_product_export_batch_items WHERE batch_id=p_batch ORDER BY id FOR UPDATE NOWAIT;
  IF NOT jumia_pf.handoff_matches(p_batch) THEN RETURN NULL; END IF;
  IF NOT jumia_pf.source_variant_scope_valid(b.merchant_id,ids)
    OR EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=p_batch) OR NOT EXISTS (
    SELECT FROM public.categories WHERE id=b.source_category_id AND merchant_id=b.merchant_id
      AND is_active AND lower(btrim(name))='gaming') THEN RETURN NULL; END IF;

  IF EXISTS (
    WITH sources AS MATERIALIZED (
      SELECT p.id,p.sku,p.has_variants,
        private.jumia_product_export_source_version_v1(b.merchant_id,p.id) AS digest,
        (SELECT v.sku FROM public.product_variants v WHERE v.product_id=p.id
          AND v.merchant_id=b.merchant_id AND NOT v.is_inventory_anchor ORDER BY v.id LIMIT 1) AS first_sku
      FROM public.products p WHERE p.id=ANY(ids) AND p.merchant_id=b.merchant_id
        AND (SELECT coalesce(array_agg(v.id) FILTER (WHERE v.is_inventory_anchor),'{}'::uuid[])
          FROM public.product_variants v WHERE v.product_id=p.id AND v.merchant_id=b.merchant_id)
          =CASE WHEN p.inventory_anchor_variant_id IS NULL THEN '{}'::uuid[] ELSE ARRAY[p.inventory_anchor_variant_id] END
        AND (p.category_id=b.source_category_id OR EXISTS (SELECT FROM public.product_categories c
          WHERE c.product_id=p.id AND c.category_id=b.source_category_id))
    )
    SELECT FROM public.jumia_product_export_batch_items i
    LEFT JOIN sources p ON p.id=i.product_id
    LEFT JOIN public.product_variants v ON v.id=i.variant_id AND v.product_id=p.id
      AND v.merchant_id=b.merchant_id AND NOT v.is_inventory_anchor
    WHERE i.batch_id=p_batch AND (i.merchant_id<>b.merchant_id OR i.submission_status<>'queued'
      OR i.batch_feed_id IS NOT NULL OR i.duplicate_check_status<>'queued' OR i.preflight_claim_generation<>0
      OR i.preflight_claim_token IS NOT NULL OR i.preflight_claim_deadline IS NOT NULL
      OR i.source_product_id IS DISTINCT FROM p.id OR i.source_variant_id IS DISTINCT FROM v.id
      OR i.variant_id IS DISTINCT FROM v.id OR i.source_version IS DISTINCT FROM p.digest
      OR NOT jumia_pf.family_matches(i.product_id,v.id) OR (v.id IS NULL AND p.first_sku IS NOT NULL)
      OR i.seller_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN p.sku ELSE v.sku END)
      OR i.parent_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN p.sku ELSE p.first_sku END)
      OR i.seller_sku<>btrim(i.seller_sku,
        U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
      OR octet_length(i.seller_sku)>512 OR i.mapping_intent<>'{}'::jsonb
      OR EXISTS (SELECT FROM public.jumia_product_mappings m WHERE m.jumia_shop_id=b.jumia_shop_id
        AND (nullif(btrim(m.jumia_seller_sku),'') IS NULL OR m.jumia_seller_sku=i.seller_sku OR m.jumia_sku=i.seller_sku)))
  ) OR private.merchant_has_marketplace_sync_v1(b.merchant_id,clock_timestamp()) IS NOT TRUE THEN RETURN NULL; END IF;

  SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(i.id,i.source_product_id,i.source_variant_id,
    i.source_version,i.parent_sku,i.seller_sku,i.jumia_category_code) ORDER BY i.id)::text,'UTF8')),'hex')
    INTO source_digest FROM public.jumia_product_export_batch_items i WHERE i.batch_id=p_batch;
  RETURN jsonb_build_object('batchId',b.id,'merchantId',b.merchant_id,'integrationId',b.integration_id,
    'authorizationId',grant_id,'epochId',e.epoch_id,'environment',e.environment,
    'origin',CASE e.environment WHEN 'production' THEN 'https://vendor-api.jumia.com'
      WHEN 'staging' THEN 'https://vendor-api-staging.jumia.com' END,
    'shopId',b.jumia_shop_id,'businessClientCode',b.business_client_code,'countryCode',b.country_code,
    'requestFingerprint',b.request_fingerprint,'sourceDigest',source_digest);
END $$;

-- A distinct signed purpose for the source-only scheduler. Preserve the
-- existing RPC signature, grants and historical reader for dormant fixtures.
CREATE OR REPLACE FUNCTION public.read_jumia_preflight_proof_candidate(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  purpose text; anchored boolean; k uuid; scope jsonb; d jumia_pf.destination%ROWTYPE;
  shortlisted_at timestamptz; checked_at timestamptz;
BEGIN
  BEGIN
    purpose:=current_setting('request.jwt.claims',true)::jsonb->>'jumia_proof_context';
  EXCEPTION WHEN data_exception THEN RETURN NULL;
  END;
  IF purpose IS NULL OR purpose COLLATE "C" NOT IN ('read-candidate','read-anchored-candidate')
    OR jumia_pf.proof_allowed(purpose,p_environment) IS NULL THEN RETURN NULL; END IF;

  anchored:=purpose='read-anchored-candidate';
  -- Same as issuance: the post-lock slot check must see a writer who
  -- committed after the shortlist, not an older fixed transaction snapshot.
  IF anchored AND current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  shortlisted_at:=clock_timestamp();
  FOR k IN SELECT b.id FROM public.jumia_product_export_batches b
    JOIN jumia_pf.connection_epoch e ON e.integration_id=b.integration_id AND e.merchant_id=b.merchant_id
      AND NOT e.invalidated AND e.environment=p_environment AND e.established_at<=b.created_at
    LEFT JOIN jumia_pf.destination candidate ON candidate.batch_id=b.id
    JOIN private.jumia_verified_batch_handoffs_v1 h ON h.batch_id=b.id AND h.shop_id COLLATE "C"=b.jumia_shop_id
    WHERE b.status='preflight' AND (candidate.batch_id IS NULL OR (NOT candidate.acquired AND NOT candidate.invalidated
      AND candidate.environment=p_environment AND candidate.authorization_id=e.authorization_id
      AND candidate.proof_expires_at<=clock_timestamp()))
    AND (NOT anchored OR (isfinite(b.created_at) AND b.created_at<=shortlisted_at
      AND EXISTS (SELECT FROM jumia_pf.batch_connection_epoch x WHERE x.batch_id=b.id AND x.epoch_id=e.epoch_id)
      AND NOT EXISTS (SELECT FROM jumia_pf.shops_observation o WHERE o.kind='accepted-proof' AND o.target_id=b.id
        AND o.state<>'invalidated' AND o.expires_at>shortlisted_at)))
    -- Lock at most eight after filtering, with the same cold rotation.
    ORDER BY random() LIMIT 8
  LOOP
    BEGIN
      scope:=jumia_pf.proof_scope(k,p_environment);
      IF scope IS NOT NULL THEN
        SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=k;
        checked_at:=clock_timestamp();
        IF (NOT FOUND OR jumia_pf.missed_first_acquisition(d,scope,checked_at) IS TRUE)
          AND (NOT anchored OR (EXISTS (SELECT FROM jumia_pf.batch_connection_epoch x
            JOIN public.jumia_product_export_batches b ON b.id=x.batch_id
            WHERE x.batch_id=k AND x.epoch_id=(scope->>'epochId')::uuid AND isfinite(b.created_at) AND b.created_at<=checked_at)
            AND NOT EXISTS (SELECT FROM jumia_pf.shops_observation o WHERE o.kind='accepted-proof' AND o.target_id=k
              AND o.state<>'invalidated' AND o.expires_at>checked_at)))
          AND private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,clock_timestamp()) IS TRUE
          AND jumia_pf.proof_allowed(purpose,p_environment) IS NOT NULL THEN RETURN scope; END IF;
      END IF;
      -- Discard canonical locks on rejected targets before trying again.
      RAISE lock_not_available;
    EXCEPTION WHEN lock_not_available THEN CONTINUE;
    END;
  END LOOP;
  RETURN NULL;
END $$;

COMMIT;
