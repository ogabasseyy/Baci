-- Advance past cold receipts whose canonical source has already been
-- rejected under the existing worker lock order. This is queue metadata, not
-- evidence, a reservation, a terminal transition, or a new authority.
ALTER TABLE jumia_pf.destination ADD COLUMN rejected_cold_receipt_id uuid;

-- Preserve the claim/finish lock order. Only unacquired proofs are time-bounded.
CREATE OR REPLACE FUNCTION jumia_pf.lock_scope(k uuid, env text, bootstrap boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  b public.jumia_product_export_batches%ROWTYPE;
  d jumia_pf.destination%ROWTYPE;
  ids uuid[];
  grant_id uuid;
  checked_at timestamptz;
BEGIN
  SELECT m.jumia_authorization_id INTO grant_id FROM public.marketplace_integrations m
    JOIN public.jumia_product_export_batches x ON x.integration_id=m.id AND x.merchant_id=m.merchant_id
    WHERE x.id=k AND m.platform='jumia' AND m.is_active AND m.connection_method='self_authorization'
      AND m.shop_id=x.jumia_shop_id AND m.marketplace_key=x.business_client_code AND m.country_code='NG'
    FOR UPDATE OF m NOWAIT;
  IF grant_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO b FROM public.jumia_product_export_batches WHERE id=k AND status='preflight'
    AND total_items BETWEEN 1 AND 2000 FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds WHERE batch_id=k ORDER BY id FOR UPDATE NOWAIT;
  IF FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.jumia_authorizations WHERE id=grant_id AND merchant_id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=k AND environment=env
    AND authorization_id=grant_id AND NOT invalidated FOR UPDATE NOWAIT;
  IF NOT FOUND OR (NOT d.acquired AND NOT bootstrap)
    OR NOT jumia_pf.acquisition_is_current(d.acquired,d.proof_expires_at,clock_timestamp())
    OR (NOT d.acquired AND d.rejected_cold_receipt_id IS NOT NULL
      AND d.rejected_cold_receipt_id=d.proof_receipt_id) THEN RETURN false; END IF;
  PERFORM 1 FROM public.merchants WHERE id=b.merchant_id FOR SHARE NOWAIT;
  SELECT array_agg(DISTINCT source_product_id) INTO ids
    FROM public.jumia_product_export_batch_items WHERE batch_id=k;
  PERFORM 1 FROM public.products WHERE id=ANY(ids) ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.categories WHERE id=b.source_category_id OR id IN (
    SELECT category_id FROM public.products WHERE id=ANY(ids)
    UNION SELECT category_id FROM public.product_categories WHERE product_id=ANY(ids))
    ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_categories WHERE product_id=ANY(ids)
    ORDER BY product_id,category_id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_variants WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.product_feed_images WHERE product_id=ANY(ids) ORDER BY product_id,id FOR UPDATE NOWAIT;
  PERFORM 1 FROM public.jumia_product_export_batch_items WHERE batch_id=k ORDER BY id FOR UPDATE NOWAIT;
  PERFORM 1 FROM jumia_pf.reservation WHERE batch_id=k ORDER BY environment,shop,sku FOR UPDATE NOWAIT;

  IF (SELECT count(*) FROM public.jumia_product_export_batch_items WHERE batch_id=k)<>b.total_items
    OR EXISTS (SELECT FROM public.jumia_product_export_batch_items i WHERE i.batch_id=k
      AND (i.submission_status<>'queued' OR i.batch_feed_id IS NOT NULL
        OR i.duplicate_check_status NOT IN ('queued','checking','not_found') OR i.mapping_intent<>'{}'::jsonb
        OR EXISTS (SELECT FROM public.jumia_product_mappings m WHERE m.jumia_shop_id=b.jumia_shop_id
          AND (nullif(btrim(m.jumia_seller_sku),'') IS NULL OR m.jumia_seller_sku=i.seller_sku
            OR m.jumia_sku=i.seller_sku)))) THEN RETURN false; END IF;
  IF NOT d.acquired AND (b.cancelled_items<>0 OR EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=k)
    OR EXISTS (SELECT FROM public.jumia_product_export_batch_items WHERE batch_id=k
      AND (duplicate_check_status<>'queued' OR preflight_claim_generation<>0
        OR preflight_claim_token IS NOT NULL OR preflight_claim_deadline IS NOT NULL))) THEN RETURN false; END IF;

  IF NOT jumia_pf.source_variant_scope_valid(b.merchant_id,ids)
    OR NOT EXISTS (SELECT FROM public.categories WHERE id=b.source_category_id
    AND merchant_id=b.merchant_id AND is_active AND lower(btrim(name))='gaming')
    OR EXISTS (
      WITH sources AS MATERIALIZED (
        SELECT p.id,p.sku,p.has_variants,p.inventory_anchor_variant_id,
          private.jumia_product_export_source_version_v1(b.merchant_id,p.id) AS digest,
          (SELECT v.sku FROM public.product_variants v WHERE v.product_id=p.id
            AND v.merchant_id=b.merchant_id AND NOT v.is_inventory_anchor ORDER BY v.id LIMIT 1) AS first_sku
        FROM public.products p WHERE p.id=ANY(ids) AND p.merchant_id=b.merchant_id
          AND (SELECT coalesce(array_agg(v.id) FILTER (WHERE v.is_inventory_anchor),'{}'::uuid[])
            FROM public.product_variants v WHERE v.product_id=p.id AND v.merchant_id=b.merchant_id)
            =CASE WHEN p.inventory_anchor_variant_id IS NULL THEN '{}'::uuid[]
              ELSE ARRAY[p.inventory_anchor_variant_id] END
          AND (p.category_id=b.source_category_id OR EXISTS (SELECT FROM public.product_categories c
            WHERE c.product_id=p.id AND c.category_id=b.source_category_id))
      )
      SELECT FROM public.jumia_product_export_batch_items i
      LEFT JOIN sources p ON p.id=i.product_id
      LEFT JOIN public.product_variants v ON v.id=i.variant_id AND v.product_id=p.id
        AND v.merchant_id=b.merchant_id AND NOT v.is_inventory_anchor
      WHERE i.batch_id=k AND (i.source_product_id IS DISTINCT FROM p.id OR i.source_variant_id IS DISTINCT FROM v.id
        OR i.variant_id IS DISTINCT FROM v.id OR i.source_version IS DISTINCT FROM p.digest
        OR p.has_variants IS DISTINCT FROM (v.id IS NOT NULL)
        OR (v.id IS NULL AND p.first_sku IS NOT NULL)
        OR i.seller_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN p.sku ELSE v.sku END)
        OR i.parent_sku COLLATE "C" IS DISTINCT FROM (CASE WHEN v.id IS NULL THEN p.sku ELSE p.first_sku END)
        OR i.seller_sku<>btrim(i.seller_sku,
          U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
        OR octet_length(i.seller_sku)>512)
    ) THEN
    -- Only a positive canonical mismatch after the full source/destination
    -- lock can retire this receipt from first acquisition. Entitlement, mapping
    -- or reservation overlap, and transient locks never write this marker.
    checked_at:=clock_timestamp();
    IF NOT d.acquired AND d.proof_receipt_id IS NOT NULL AND d.proof_expires_at>checked_at
      AND jumia_pf.allowed() AND private.merchant_has_marketplace_sync_v1(b.merchant_id,checked_at) IS TRUE THEN
      UPDATE jumia_pf.destination
        SET rejected_cold_receipt_id=d.proof_receipt_id
        WHERE batch_id=k AND NOT acquired AND NOT invalidated
          AND (proof_receipt_id,proof_expires_at,environment,authorization_id)
            =(d.proof_receipt_id,d.proof_expires_at,d.environment,d.authorization_id);
      checked_at:=clock_timestamp();
      IF NOT FOUND OR d.proof_expires_at<=checked_at OR NOT jumia_pf.allowed()
        OR private.merchant_has_marketplace_sync_v1(b.merchant_id,checked_at) IS NOT TRUE THEN RAISE lock_not_available; END IF;
    END IF;
    RETURN false;
  END IF;

  IF NOT jumia_pf.allowed() OR private.merchant_has_marketplace_sync_v1(
    b.merchant_id,clock_timestamp()) IS NOT TRUE THEN RETURN false; END IF;
  IF NOT d.acquired THEN
    IF NOT jumia_pf.acquisition_is_current(false,d.proof_expires_at,clock_timestamp()) THEN RETURN false; END IF;
    BEGIN
      -- A single ordered INSERT and unique namespace serialize overlapping sets.
      -- A conflict rolls back every row in this subtransaction, including prefixes.
      INSERT INTO jumia_pf.reservation(environment,shop,sku,item_id,batch_id,merchant_id)
        SELECT env,b.jumia_shop_id,seller_sku,id,k,merchant_id
        FROM public.jumia_product_export_batch_items WHERE batch_id=k ORDER BY seller_sku COLLATE "C";
      checked_at:=clock_timestamp();
      IF NOT jumia_pf.allowed() OR private.merchant_has_marketplace_sync_v1(b.merchant_id,checked_at) IS NOT TRUE
        OR NOT jumia_pf.acquisition_is_current(false,d.proof_expires_at,checked_at) THEN
        RAISE lock_not_available;
      END IF;
      UPDATE jumia_pf.destination SET acquired=true WHERE batch_id=k;
    EXCEPTION WHEN unique_violation THEN
      -- A reservation wait can outlive the proof even with valid JWT and
      -- entitlement. This exception path does not update destination.acquired.
      checked_at:=clock_timestamp();
      IF NOT jumia_pf.allowed() OR private.merchant_has_marketplace_sync_v1(b.merchant_id,checked_at) IS NOT TRUE
        OR NOT jumia_pf.acquisition_is_current(false,d.proof_expires_at,checked_at) THEN
        RAISE lock_not_available;
      END IF;
      UPDATE public.jumia_product_export_batches SET status='preflight_blocked',updated_at=checked_at WHERE id=k;
      -- Roll back terminal evidence too if a downstream trigger outlives it.
      checked_at:=clock_timestamp();
      IF NOT jumia_pf.allowed() OR private.merchant_has_marketplace_sync_v1(b.merchant_id,checked_at) IS NOT TRUE
        OR NOT jumia_pf.acquisition_is_current(false,d.proof_expires_at,checked_at) THEN
        RAISE lock_not_available;
      END IF;
      RETURN false;
    END;
  END IF;
  IF NOT jumia_pf.allowed() OR private.merchant_has_marketplace_sync_v1(
    b.merchant_id,clock_timestamp()) IS NOT TRUE THEN
    RAISE lock_not_available;
  END IF;
  RETURN (SELECT count(*)=b.total_items FROM jumia_pf.reservation r
    WHERE r.batch_id=k AND r.shop=b.jumia_shop_id AND r.environment=env);
END $$;

CREATE OR REPLACE FUNCTION public.claim_jumia_export_preflight(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE k uuid; target uuid; t timestamptz;
BEGIN
  IF NOT jumia_pf.allowed() THEN RETURN NULL; END IF;
  t:=clock_timestamp();
  FOR k IN
    WITH eligible AS MATERIALIZED (
      SELECT b.id,b.updated_at,d.acquired,d.proof_expires_at
      FROM public.jumia_product_export_batches b JOIN jumia_pf.destination d ON d.batch_id=b.id
      WHERE b.status='preflight' AND NOT d.invalidated AND d.environment=p_environment
        AND jumia_pf.acquisition_is_current(d.acquired,d.proof_expires_at,t)
        AND (d.acquired OR d.rejected_cold_receipt_id IS NULL OR d.rejected_cold_receipt_id<>d.proof_receipt_id)
        AND NOT EXISTS (SELECT FROM public.jumia_product_export_batch_items i
          WHERE i.batch_id=b.id AND i.preflight_claim_deadline>t)
        AND EXISTS (SELECT FROM public.jumia_product_export_batch_items i
          LEFT JOIN jumia_pf.reservation r ON r.item_id=i.id
          WHERE i.batch_id=b.id AND i.duplicate_check_status IN ('queued','checking')
            AND coalesce(i.preflight_claim_deadline,'-infinity')<=t AND coalesce(r.due,'-infinity')<=t)
    ), cold AS (
      SELECT id,updated_at,proof_expires_at FROM eligible WHERE NOT acquired
        ORDER BY proof_expires_at NULLS LAST,updated_at,id LIMIT 8
    ), continuing AS (
      SELECT id,updated_at,random() AS rotate FROM eligible WHERE acquired ORDER BY rotate,id LIMIT 8
    ), shortlist AS (
      -- Reserve shortlist space for both classes. First acquisition competes
      -- by expiry; existing traversal still rotates past ineligible rows. Only
      -- rank the bounded shortlists, then try at most eight candidates total.
      SELECT id,updated_at,row_number() OVER (ORDER BY proof_expires_at NULLS LAST,updated_at,id) AS position FROM cold
      UNION ALL
      SELECT id,updated_at,row_number() OVER (ORDER BY rotate,id) AS position FROM continuing
    ) SELECT id FROM shortlist ORDER BY position,updated_at,id LIMIT 8
  LOOP
    BEGIN
      IF NOT jumia_pf.lock_scope(k,p_environment,true) THEN CONTINUE; END IF;
      t:=clock_timestamp();
      IF EXISTS (SELECT FROM public.jumia_product_export_batch_items WHERE batch_id=k
        AND preflight_claim_deadline>t) THEN CONTINUE; END IF;
      SELECT i.id INTO target FROM public.jumia_product_export_batch_items i
        JOIN jumia_pf.reservation r ON r.item_id=i.id
        WHERE i.batch_id=k AND i.duplicate_check_status IN ('queued','checking') AND r.due<=t
        ORDER BY r.due,i.id LIMIT 1;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF EXISTS (SELECT FROM jumia_pf.reservation WHERE item_id=target AND started<=t-interval '48 hours') THEN
        UPDATE public.jumia_product_export_batches SET status='preflight_blocked',updated_at=t WHERE id=k;
        CONTINUE;
      END IF;
      UPDATE jumia_pf.reservation SET started=coalesce(started,t) WHERE item_id=target;
      UPDATE public.jumia_product_export_batch_items SET duplicate_check_status='checking',
        preflight_claim_token=gen_random_uuid(),preflight_claim_generation=preflight_claim_generation+1,
        preflight_claim_deadline=t+interval '90 seconds',updated_at=t WHERE id=target;
      UPDATE public.jumia_product_export_batches SET updated_at=t WHERE id=k;
      RETURN jumia_pf.snapshot(target);
    EXCEPTION WHEN lock_not_available THEN CONTINUE;
    END;
  END LOOP;
  RETURN NULL;
END $$;
