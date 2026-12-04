-- Dormant R3-native overlap. No authority from a legacy row or timestamp.
BEGIN;
CREATE TABLE jumia_order_private.work_overlap (
  window_id uuid NOT NULL, order_id text COLLATE "C" NOT NULL,
  predecessor_window_id uuid NOT NULL CHECK (predecessor_window_id<>window_id),
  cache_id uuid NOT NULL, cache_xmin xid NOT NULL, delivery_attempt_id uuid NOT NULL,
  PRIMARY KEY(window_id,order_id),
  FOREIGN KEY(window_id,order_id) REFERENCES jumia_order_private.work_import(window_id,order_id),
  FOREIGN KEY(predecessor_window_id,order_id) REFERENCES jumia_order_private.work_import(window_id,order_id)
);
CREATE INDEX jumia_order_overlap_predecessor ON jumia_order_private.work_overlap(predecessor_window_id,order_id);
ALTER TABLE jumia_order_private.work_overlap ENABLE ROW LEVEL SECURITY;
-- Select the latest finished proof first. A changed owner or a broken latest
-- receipt must not fall back to an older matching-looking revision.
CREATE FUNCTION jumia_order_private.find_work_overlap(l jumia_order_private.lease,p_order text)
RETURNS jumia_order_private.work_overlap LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE prior_lease jumia_order_private.lease; r jumia_order_private.work_import; m jumia_order_private.member; attempt uuid;
BEGIN
  SELECT h.* INTO prior_lease FROM jumia_order_private.work_window w JOIN jumia_order_private.lease h ON h.id=w.active_lease_id
    WHERE w.integration_id=l.integration_id AND w.id<>l.work_window_id AND w.finished_at IS NOT NULL
      AND w.verified_lease_id=h.id AND w.manifest_attested AND w.superseded_by IS NULL AND h.state='finished'
      AND h.work_window_id=w.id AND EXISTS(SELECT FROM jumia_order_private.work_import x WHERE x.window_id=w.id AND x.order_id=p_order)
    ORDER BY h.upper_cursor DESC,w.id LIMIT 1 FOR SHARE OF w,h NOWAIT;
  IF NOT FOUND OR prior_lease.upper_cursor>l.prior_cursor OR ROW(prior_lease.merchant_id,prior_lease.integration_id,prior_lease.authorization_id,
      prior_lease.environment,prior_lease.shop_id,prior_lease.marketplace_key,prior_lease.country_code,prior_lease.revision,prior_lease.grant_xmin)
    IS DISTINCT FROM ROW(l.merchant_id,l.integration_id,l.authorization_id,l.environment,l.shop_id,l.marketplace_key,l.country_code,
      l.revision,l.grant_xmin) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=prior_lease.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_order_private.verify_work_import(prior_lease,r) IS NOT TRUE THEN RETURN NULL; END IF;
  m:=jumia_order_private.work_cache_receipt(prior_lease,r); IF m.cache_id IS NULL THEN RETURN NULL; END IF;
  SELECT n.attempt_id INTO attempt FROM jumia_order_private.notification_receipt n WHERE n.environment=l.environment
    AND n.merchant_id=l.merchant_id AND n.shop_id=l.shop_id AND n.marketplace_key=l.marketplace_key AND n.order_id=p_order
    AND n.baci_order_id=r.canonical_id AND n.delivered_at<=clock_timestamp() FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN ROW(l.work_window_id,p_order,prior_lease.work_window_id,m.cache_id,m.cache_xmin,attempt)::jumia_order_private.work_overlap;
END $$;
-- Called only after the active lease/member and canonical child set are locked.
-- NULL means there was no predecessor; false is an explicit conflict.
CREATE FUNCTION jumia_order_private.recheck_work_overlap_cache(l jumia_order_private.lease,p_order text,p_canonical uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE h jumia_order_private.work_overlap;
BEGIN
  SELECT * INTO h FROM jumia_order_private.work_overlap WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_orders j JOIN jumia_order_private.cache_binding b ON b.cache_id=j.id
    WHERE j.id=h.cache_id AND j.xmin=h.cache_xmin AND j.baci_order_id=p_canonical AND j.merchant_id=l.merchant_id
      AND j.jumia_order_id=p_order AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key
      AND b.baci_order_id=p_canonical AND b.order_id=p_order AND b.environment=l.environment AND b.merchant_id=l.merchant_id
      AND b.integration_id=l.integration_id AND b.authorization_id=l.authorization_id AND b.shop_id=l.shop_id
      AND b.marketplace_key=l.marketplace_key AND b.country_code=l.country_code FOR UPDATE OF j NOWAIT FOR SHARE OF b NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM jumia_order_private.notification_receipt n WHERE n.attempt_id=h.delivery_attempt_id AND n.environment=l.environment
    AND n.merchant_id=l.merchant_id AND n.shop_id=l.shop_id AND n.marketplace_key=l.marketplace_key AND n.order_id=p_order
    AND n.baci_order_id=p_canonical AND n.delivered_at<=clock_timestamp() FOR SHARE NOWAIT;
  RETURN FOUND;
END $$;

-- Keep the exact billed item set and merchant-linked physical IDs. Provider
-- additions/removals hold; fresh monetary values belong in the Jumia cache.
CREATE FUNCTION jumia_order_private.reconcile_work_overlap_items(p_canonical uuid,p_items jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE protected_before jsonb; protected_after jsonb; tax_before jsonb; tax_after jsonb;
  previous_suppression text;
BEGIN
  IF (SELECT count(*) FROM public.order_items c WHERE c.order_id=p_canonical)<>jsonb_array_length(p_items)
    OR EXISTS(SELECT FROM public.order_items c WHERE c.order_id=p_canonical AND
      (c.fulfillment_data->>'source_platform' IS DISTINCT FROM 'jumia' OR NOT EXISTS(SELECT FROM jsonb_array_elements(p_items) x(value)
        WHERE x.value#>>'{fulfillment_data,jumia_order_item_id}'=c.fulfillment_data->>'jumia_order_item_id'))) THEN RETURN false; END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(p_items) x(value) WHERE
    nullif(btrim(x.value->>'name'),'') IS NULL OR jsonb_typeof(x.value->'price') IS DISTINCT FROM 'number'
      OR (x.value->>'price')::numeric NOT BETWEEN 0 AND 99999999.99
      OR (x.value ? 'line_extension_amount' AND (jsonb_typeof(x.value->'line_extension_amount') NOT IN ('number','null')
        OR (x.value->>'line_extension_amount')::numeric<0))
      OR (x.value->'fulfillment_data')-ARRAY['source_platform','jumia_order_item_id','seller_sku','status']<>'{}'::jsonb) THEN RETURN false; END IF;
  SELECT to_jsonb(o)-'updated_at' INTO protected_before FROM public.orders o WHERE id=p_canonical FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]') INTO tax_before FROM (SELECT t.*,t.xmin::text AS tuple_version
    FROM public.order_tax_subtotals t WHERE t.order_id=p_canonical ORDER BY t.id LIMIT 129 FOR UPDATE NOWAIT) s;
  IF jsonb_array_length(tax_before)>128 THEN RETURN false; END IF;
  -- Scope the local override to the child write; a failed write rolls it back with the statement.
  previous_suppression:=current_setting('baci.order_notification_outbox.suppress_enqueue',true);
  PERFORM set_config('baci.order_notification_outbox.suppress_enqueue','true',true);
  UPDATE public.order_items c SET name=x.name,image_url=x.image_url,item_description=x.item_description,
      sellers_item_id=x.sellers_item_id,fulfillment_data=c.fulfillment_data||x.fulfillment_data
    FROM jsonb_to_recordset(p_items) x(name text,image_url text,item_description text,sellers_item_id text,fulfillment_data jsonb)
    WHERE c.order_id=p_canonical AND c.fulfillment_data->>'jumia_order_item_id'=x.fulfillment_data->>'jumia_order_item_id'
      AND ROW(c.name,c.image_url,c.item_description,c.sellers_item_id,c.fulfillment_data)
        IS DISTINCT FROM ROW(x.name,x.image_url,x.item_description,x.sellers_item_id,c.fulfillment_data||x.fulfillment_data);
  PERFORM set_config('baci.order_notification_outbox.suppress_enqueue',coalesce(previous_suppression,''),true);
  -- Even a descriptive child update runs the tax aggregation trigger. Refuse
  -- and roll back any indirect order or physical tax-breakdown change.
  SELECT to_jsonb(o)-'updated_at' INTO protected_after FROM public.orders o WHERE id=p_canonical;
  SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]') INTO tax_after FROM (SELECT t.*,t.xmin::text AS tuple_version
    FROM public.order_tax_subtotals t WHERE t.order_id=p_canonical ORDER BY t.id LIMIT 129 FOR UPDATE NOWAIT) s;
  IF protected_after IS DISTINCT FROM protected_before OR tax_after IS DISTINCT FROM tax_before THEN RAISE lock_not_available; END IF;
  RETURN true;
END $$;
CREATE OR REPLACE FUNCTION jumia_order_private.work_member_status(l jumia_order_private.lease,p_order text) RETURNS text
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE r jumia_order_private.work_import; m jumia_order_private.member; n jumia_order_private.notification_receipt;
  predecessor boolean;
BEGIN
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN 'pending'; END IF;
  IF jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  m:=jumia_order_private.work_cache_receipt(l,r);
  IF m.cache_id IS NULL THEN
    predecessor:=jumia_order_private.recheck_work_overlap_cache(l,p_order,r.canonical_id);
    IF predecessor THEN RETURN 'pending'; END IF;
    IF predecessor IS FALSE THEN RAISE lock_not_available; END IF;
  END IF;
  SELECT * INTO n FROM jumia_order_private.notification_receipt WHERE environment=l.environment AND merchant_id=l.merchant_id
    AND shop_id=l.shop_id AND marketplace_key=l.marketplace_key AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN
    IF (m.cache_id IS NOT NULL AND EXISTS (SELECT FROM public.jumia_orders WHERE id=m.cache_id AND notification_sent IS TRUE))
      OR EXISTS(SELECT FROM jumia_order_private.work_overlap WHERE window_id=l.work_window_id AND order_id=p_order) THEN RAISE lock_not_available; END IF;
    RETURN 'pending';
  END IF;
  IF m.cache_id IS NULL OR n.baci_order_id<>r.canonical_id OR n.delivered_at IS NULL OR n.delivered_at>clock_timestamp()
    OR EXISTS(SELECT FROM jumia_order_private.work_overlap WHERE window_id=l.work_window_id AND order_id=p_order
      AND delivery_attempt_id<>n.attempt_id) THEN RAISE lock_not_available; END IF;
  RETURN 'completed';
END $$;
CREATE OR REPLACE FUNCTION jumia_order_private.import_work_member(p_lease uuid,p_order text,p_listing text,p_projection jsonb,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  l jumia_order_private.lease; m jumia_order_private.work_member; r jumia_order_private.work_import;
  current_cache jumia_order_private.member; o public.orders; input_digest bytea; item_count integer;
  overlap jumia_order_private.work_overlap; previous_import jumia_order_private.work_import;
  keys text[]:=ARRAY['order_number','customer_name','customer_email','customer_phone','shipping_status','payment_status','total',
    'subtotal','shipping_fee','tax_amount','discount_amount','currency','original_currency','original_total','notes','shipping_address',
    'created_at','updated_at','jumia_order_number','jumia_status','expected_item_count'];
BEGIN
  IF jsonb_typeof(p_projection)<>'object' OR octet_length(p_projection::text)>32768 OR NOT (p_projection ?& keys)
    OR p_projection-keys<>'{}'::jsonb OR jsonb_typeof(p_items)<>'array' OR octet_length(p_items::text)>524288 THEN RETURN NULL; END IF;
  item_count:=jsonb_array_length(p_items);
  IF item_count NOT BETWEEN 1 AND 128 OR p_projection->'expected_item_count' IS DISTINCT FROM to_jsonb(item_count)
    OR EXISTS(SELECT FROM jsonb_array_elements(p_items) WITH ORDINALITY i(value,ordinality) WHERE jsonb_typeof(i.value)<>'object'
      OR i.value-ARRAY['name','price','quantity','line_id','line_extension_amount','fulfillment_data','product_id','image_url',
        'item_description','sellers_item_id']<>'{}'::jsonb
      OR i.value->'line_id' IS DISTINCT FROM to_jsonb(i.ordinality) OR i.value->'quantity' IS DISTINCT FROM '1'::jsonb
      OR (i.value ? 'product_id' AND i.value->'product_id'<>'null'::jsonb)
      OR i.value#>>'{fulfillment_data,source_platform}' IS DISTINCT FROM 'jumia'
      OR jsonb_typeof(i.value#>'{fulfillment_data,jumia_order_item_id}') IS DISTINCT FROM 'string'
      OR octet_length(i.value#>>'{fulfillment_data,jumia_order_item_id}') NOT BETWEEN 1 AND 256)
    OR item_count<>(SELECT count(DISTINCT (i.value#>>'{fulfillment_data,jumia_order_item_id}') COLLATE "C") FROM jsonb_array_elements(p_items) i(value)) THEN RETURN NULL; END IF;
  l:=jumia_order_private.lock_work_lease(p_lease);
  IF l.id IS NULL OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id AND w.verified_lease_id=l.id) THEN RETURN NULL; END IF;
  SELECT * INTO m FROM jumia_order_private.work_member WHERE window_id=l.work_window_id AND order_id=p_order
    AND listing_fingerprint=p_listing AND updated_at_text=p_projection->>'updated_at' AND total_items=item_count FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  input_digest:=sha256(convert_to(jsonb_build_array(p_projection,p_items)::text,'UTF8'));
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF FOUND THEN
    IF input_digest<>r.input_digest OR jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RETURN NULL; END IF;
    -- Unknown delivery still holds, even if a previous attestation preceded the notification claim.
    PERFORM jumia_order_private.work_member_status(l,p_order);
    current_cache:=jumia_order_private.work_cache_receipt(l,r);
  ELSE
    IF (SELECT coalesce(sum(x.item_count),0) FROM jumia_order_private.work_import x WHERE window_id=l.work_window_id)+item_count>10000 THEN RETURN NULL; END IF;
    o:=jsonb_populate_record(NULL::public.orders,p_projection);
    IF o.order_number IS NULL OR btrim(o.order_number)='' OR NOT isfinite(o.created_at) OR NOT isfinite(o.updated_at)
      OR o.shipping_status IS NULL OR o.shipping_status NOT IN ('pending','processing','shipped','delivered','cancelled','returned')
      OR o.payment_status IS NULL OR o.payment_status NOT IN ('unpaid','pending','paid','refunded','failed','cancelled')
      OR jsonb_typeof(o.shipping_address) IS DISTINCT FROM 'object' OR o.currency COLLATE "C" !~ '^[A-Z]{3}$'
      OR EXISTS (SELECT FROM unnest(ARRAY[o.total,o.subtotal,o.shipping_fee,o.tax_amount,o.discount_amount,o.original_total]) money
        WHERE money IS NULL OR money<0 OR money>99999999.99) THEN RETURN NULL; END IF;
    IF EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id COLLATE "C"=p_order)
      OR EXISTS(SELECT FROM public.orders WHERE merchant_id=l.merchant_id AND external_source='jumia' AND external_id COLLATE "C"=p_order)
      OR EXISTS(SELECT FROM jumia_order_private.notification_receipt WHERE environment=l.environment AND merchant_id=l.merchant_id
        AND shop_id=l.shop_id AND marketplace_key=l.marketplace_key AND order_id=p_order) THEN
      -- With a fresh matched manifest, only prior R3 completion authorizes touching an existing canonical.
      overlap:=jumia_order_private.find_work_overlap(l,p_order);
      IF overlap.predecessor_window_id IS NULL THEN RETURN NULL; END IF;
      SELECT * INTO previous_import FROM jumia_order_private.work_import WHERE window_id=overlap.predecessor_window_id AND order_id=p_order;
      r.canonical_id:=previous_import.canonical_id;
      IF input_digest<>previous_import.input_digest
        AND jumia_order_private.reconcile_work_overlap_items(r.canonical_id,p_items) IS NOT TRUE THEN RETURN NULL; END IF;
    ELSE
      r.canonical_id:=gen_random_uuid();
      INSERT INTO public.orders(id,merchant_id,order_number,customer_name,customer_email,customer_phone,shipping_status,payment_status,
        total,subtotal,shipping_fee,tax_amount,discount_amount,currency,original_currency,original_total,source,payment_method,
        notes,shipping_address,tracking_token,created_at,updated_at,external_source,external_id,imported_at,import_metadata)
      VALUES(r.canonical_id,l.merchant_id,o.order_number,o.customer_name,o.customer_email,o.customer_phone,o.shipping_status,o.payment_status,
        o.total,o.subtotal,o.shipping_fee,o.tax_amount,o.discount_amount,o.currency,o.original_currency,o.original_total,'jumia','jumia',
        o.notes,o.shipping_address,replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),o.created_at,o.updated_at,'jumia',p_order,
        clock_timestamp(),jsonb_build_object('platform','jumia','shopId',l.shop_id,'marketplaceKey',l.marketplace_key,'jumiaOrderId',p_order,
          'jumiaOrderNumber',p_projection->>'jumia_order_number','jumiaStatus',p_projection->>'jumia_status','jumiaUpdatedAt',m.updated_at_text,
          'workIntegrationId',l.integration_id,'workAuthorizationId',l.authorization_id,'workEnvironment',l.environment));
      -- Authorized new parents reuse the item primitive without patching fulfillment.
      PERFORM public.replace_order_items(r.canonical_id,p_items,l.merchant_id,true,NULL);
    END IF;
    SELECT xmin INTO r.canonical_xmin FROM public.orders WHERE id=r.canonical_id FOR UPDATE NOWAIT;
    r.item_versions:=jumia_order_private.work_item_versions(r.canonical_id);
    IF jsonb_array_length(r.item_versions)<>item_count THEN RAISE lock_not_available; END IF;
    INSERT INTO jumia_order_private.work_import(window_id,order_id,input_digest,canonical_id,canonical_xmin,item_count,item_versions,recorded_xid)
      VALUES(l.work_window_id,p_order,input_digest,r.canonical_id,r.canonical_xmin,item_count,r.item_versions,txid_current());
    IF overlap.predecessor_window_id IS NOT NULL THEN INSERT INTO jumia_order_private.work_overlap SELECT (overlap).*; END IF;
  END IF;
  INSERT INTO jumia_order_private.member(lease_id,order_id,baci_order_id,canonical_xmin,written_digest,cache_id,cache_xmin)
    VALUES(l.id,p_order,r.canonical_id,r.canonical_xmin,current_cache.written_digest,current_cache.cache_id,current_cache.cache_xmin)
    ON CONFLICT (lease_id,order_id) DO NOTHING;
  IF NOT EXISTS(SELECT FROM jumia_order_private.member WHERE lease_id=l.id AND order_id=p_order
      AND baci_order_id=r.canonical_id AND canonical_xmin=r.canonical_xmin)
    OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('canonicalId',r.canonical_id,'jumiaOrderId',p_order);
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR raise_exception THEN RETURN NULL;
END $$;
-- Same signed public cache boundary and ACL; the first durable write also
-- pins the predecessor cache after pinning the new canonical/item receipt.
CREATE OR REPLACE FUNCTION public.write_jumia_order_scheduler_cache(p_lease_id uuid,p_cache jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  l jumia_order_private.lease%ROWTYPE; item jumia_order_private.member%ROWTYPE;
  import_evidence jumia_order_private.work_import;
  oid text:=p_cache->>'jumia_order_id'; digest bytea; cached uuid; cache_version xid; order_version xid; deadline timestamptz; env text;
BEGIN
  env:=current_setting('request.jwt.claims',true)::jsonb->>'environment';
  IF NOT jumia_order_private.allowed('cache',p_lease_id,env,oid) THEN RETURN false; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease_id AND environment=env AND state='open' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Propagate known denial into a durable failure without returning a row,
  -- a conflicting ownership key, raw exception, or partially written data.
  BEGIN
    deadline:=jumia_order_private.lock_scope(l);
    IF deadline IS NULL OR jsonb_typeof(p_cache) IS DISTINCT FROM 'object' OR octet_length(p_cache::text)>524288
      OR NOT (p_cache ?& ARRAY['merchant_id','jumia_order_id','jumia_order_number','jumia_shop_id','marketplace_key','status',
        'customer_name','customer_phone','shipping_address','items','total_amount','currency','created_at_jumia','baci_order_id','notification_sent'])
      OR (p_cache - ARRAY['merchant_id','jumia_order_id','jumia_order_number','jumia_shop_id','marketplace_key','status',
        'customer_name','customer_phone','shipping_address','items','total_amount','currency','created_at_jumia','baci_order_id','notification_sent'])<>'{}'
      OR (p_cache->>'merchant_id') COLLATE "C" IS DISTINCT FROM l.merchant_id::text
      OR (p_cache->>'jumia_shop_id') IS DISTINCT FROM l.shop_id OR (p_cache->>'marketplace_key') IS DISTINCT FROM l.marketplace_key
      OR jsonb_typeof(p_cache->'items') IS DISTINCT FROM 'array' OR jsonb_typeof(p_cache->'shipping_address') IS DISTINCT FROM 'object'
      OR jsonb_typeof(p_cache->'total_amount') IS DISTINCT FROM 'number' OR (p_cache->>'total_amount')::numeric<0
      OR jsonb_typeof(p_cache->'notification_sent') IS DISTINCT FROM 'boolean'
      OR EXISTS (SELECT FROM unnest(ARRAY['jumia_order_id','status','currency','created_at_jumia','jumia_order_number',
        'customer_name','customer_phone']) AS k WHERE jsonb_typeof(p_cache->k) IS DISTINCT FROM 'string')
      OR (p_cache->>'currency') COLLATE "C" !~ '^[A-Z]{3}$' OR NOT isfinite((p_cache->>'created_at_jumia')::timestamptz)
      THEN RAISE lock_not_available; END IF;
    SELECT * INTO item FROM jumia_order_private.member WHERE lease_id=l.id AND order_id=oid FOR UPDATE NOWAIT;
    IF NOT FOUND OR (p_cache->>'baci_order_id') COLLATE "C" IS DISTINCT FROM item.baci_order_id::text THEN RAISE lock_not_available; END IF;
    SELECT o.xmin INTO order_version FROM public.orders o WHERE o.id=item.baci_order_id AND o.merchant_id=l.merchant_id
      AND o.external_source='jumia' AND o.external_id COLLATE "C"=oid AND o.import_metadata @> jsonb_build_object(
        'platform','jumia','shopId',l.shop_id,'marketplaceKey',l.marketplace_key,'jumiaOrderId',oid) FOR SHARE NOWAIT;
    IF NOT FOUND THEN RAISE lock_not_available; END IF;
    IF l.work_window_id IS NOT NULL THEN
      SELECT * INTO import_evidence FROM jumia_order_private.work_import
        WHERE window_id=l.work_window_id AND order_id=oid AND canonical_id=item.baci_order_id FOR SHARE NOWAIT;
      IF NOT FOUND OR jumia_order_private.verify_work_import(l,import_evidence) IS NOT TRUE THEN RAISE lock_not_available; END IF;
    END IF;
    digest:=sha256(convert_to((p_cache-'notification_sent')::text,'UTF8'));
    IF item.written_digest IS NOT NULL THEN
      -- A replay may acknowledge the original physical receipt; it may not
      -- adopt a later canonical snapshot, rewrite a cache, or resurrect one.
      IF item.written_digest<>digest OR item.canonical_xmin IS DISTINCT FROM order_version THEN RAISE lock_not_available; END IF;
      PERFORM FROM public.jumia_orders j WHERE j.id=item.cache_id AND j.xmin=item.cache_xmin
        AND j.merchant_id=l.merchant_id AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key
        AND j.jumia_order_id COLLATE "C"=oid AND j.baci_order_id=item.baci_order_id FOR SHARE NOWAIT;
      IF NOT FOUND THEN RAISE lock_not_available; END IF;
    ELSE
      IF l.work_window_id IS NOT NULL AND jumia_order_private.recheck_work_overlap_cache(l,oid,item.baci_order_id) IS FALSE
        THEN RAISE lock_not_available; END IF;
      INSERT INTO public.jumia_orders AS j(merchant_id,jumia_order_id,jumia_order_number,jumia_shop_id,marketplace_key,status,
        customer_name,customer_phone,shipping_address,items,total_amount,currency,created_at_jumia,baci_order_id,notification_sent)
        VALUES(l.merchant_id,oid,p_cache->>'jumia_order_number',l.shop_id,l.marketplace_key,p_cache->>'status',
          p_cache->>'customer_name',p_cache->>'customer_phone',p_cache->'shipping_address',p_cache->'items',
          (p_cache->>'total_amount')::numeric,p_cache->>'currency',(p_cache->>'created_at_jumia')::timestamptz,item.baci_order_id,false)
        ON CONFLICT (jumia_order_id) DO UPDATE SET jumia_order_number=excluded.jumia_order_number,status=excluded.status,
          customer_name=excluded.customer_name,customer_phone=excluded.customer_phone,shipping_address=excluded.shipping_address,
          items=excluded.items,total_amount=excluded.total_amount,currency=excluded.currency,created_at_jumia=excluded.created_at_jumia
        WHERE j.merchant_id=l.merchant_id AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key
          AND j.baci_order_id=item.baci_order_id AND EXISTS(SELECT FROM jumia_order_private.cache_binding s WHERE s.cache_id=j.id
            AND s.merchant_id=l.merchant_id AND s.integration_id=l.integration_id AND s.authorization_id=l.authorization_id
            AND s.environment=l.environment AND s.shop_id=l.shop_id AND s.marketplace_key=l.marketplace_key AND s.country_code=l.country_code
            AND s.order_id=oid AND s.baci_order_id=item.baci_order_id)
        RETURNING j.id,j.xmin INTO cached,cache_version;
      IF NOT FOUND THEN RAISE lock_not_available; END IF;
      INSERT INTO jumia_order_private.cache_binding VALUES(cached,l.merchant_id,l.integration_id,l.authorization_id,
        l.environment,l.shop_id,l.marketplace_key,l.country_code,oid,item.baci_order_id) ON CONFLICT (cache_id) DO NOTHING;
      UPDATE jumia_order_private.member SET written_digest=digest,cache_id=cached,cache_xmin=cache_version,canonical_xmin=order_version
        WHERE lease_id=l.id AND order_id=oid;
    END IF;
    IF clock_timestamp()<l.opened_at OR clock_timestamp()>=deadline OR NOT jumia_order_private.allowed('cache',l.id,l.environment,oid)
      OR private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
    RETURN true;
  EXCEPTION WHEN OTHERS THEN
    UPDATE jumia_order_private.lease SET state='failed' WHERE id=l.id;
    RETURN false;
  END;
EXCEPTION WHEN data_exception OR lock_not_available THEN RETURN false;
END $$;

REVOKE ALL ON TABLE jumia_order_private.work_overlap FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
REVOKE ALL ON FUNCTION jumia_order_private.find_work_overlap(jumia_order_private.lease,text),
  jumia_order_private.recheck_work_overlap_cache(jumia_order_private.lease,text,uuid),
  jumia_order_private.reconcile_work_overlap_items(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
COMMIT;
