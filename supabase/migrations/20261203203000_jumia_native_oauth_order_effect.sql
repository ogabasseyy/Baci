-- Dormant OAuth import only. The immutable receipt is not delivery, coverage,
-- a previous-window adoption, or authority to call a provider.
BEGIN;

CREATE TABLE jumia_order_private.native_oauth_order_effect (
  window_id uuid NOT NULL, order_id text COLLATE "C" NOT NULL,
  lease_id uuid NOT NULL, merchant_id uuid NOT NULL, integration_id uuid NOT NULL,
  shop_id uuid NOT NULL, environment text COLLATE "C" NOT NULL, family_id uuid NOT NULL,
  country_code text COLLATE "C" NOT NULL, canonical_id uuid NOT NULL UNIQUE, cache_id uuid NOT NULL UNIQUE,
  input_sha256 bytea NOT NULL CHECK(octet_length(input_sha256)=32),
  canonical_input_sha256 bytea NOT NULL CHECK(octet_length(canonical_input_sha256)=32),
  cache_sha256 bytea NOT NULL CHECK(octet_length(cache_sha256)=32),
  member_stamp text NOT NULL, work_stamp text NOT NULL, canonical_stamp text NOT NULL, cache_stamp text NOT NULL,
  item_stamps jsonb NOT NULL CHECK(jsonb_typeof(item_stamps)='array' AND jsonb_array_length(item_stamps) BETWEEN 1 AND 128),
  recorded_xid bigint NOT NULL,
  PRIMARY KEY(window_id,order_id),
  FOREIGN KEY(window_id,order_id) REFERENCES jumia_order_private.work_import(window_id,order_id)
);
ALTER TABLE jumia_order_private.native_oauth_order_effect ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER jumia_guard_native_oauth_order_effect BEFORE UPDATE OR DELETE ON jumia_order_private.native_oauth_order_effect
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_native_coverage();
CREATE TRIGGER jumia_no_truncate_native_oauth_order_effect BEFORE TRUNCATE ON jumia_order_private.native_oauth_order_effect
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_order_private.guard_native_coverage();

CREATE FUNCTION jumia_order_private.native_oauth_effect_items(p_canonical uuid,p_payload boolean) RETURNS jsonb
LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_array(t.id,t.xmin::text,
    pg_relation_filenode(t.tableoid)::text||':'||t.xmin::text||':'||t.ctid::text||':'||t.cmin::text,
    t.line_id,CASE WHEN p_payload THEN jsonb_build_object('name',t.name,'price',t.price,'quantity',t.quantity,'line_id',t.line_id,
      'line_extension_amount',t.line_extension_amount,'fulfillment_data',t.fulfillment_data,'product_id',t.product_id,
      'image_url',t.image_url,'item_description',t.item_description,'sellers_item_id',t.sellers_item_id) END) ORDER BY t.id),'[]')
  FROM (SELECT i.id,i.xmin,i.tableoid,i.ctid,i.cmin,i.name,i.price,i.quantity,i.line_id,i.line_extension_amount,
    i.fulfillment_data,i.product_id,i.image_url,i.item_description,i.sellers_item_id FROM public.order_items i
    WHERE i.order_id=p_canonical ORDER BY i.id LIMIT 129 FOR SHARE NOWAIT) t
$$;

CREATE FUNCTION jumia_order_private.lock_native_oauth_order_effect(p_lease uuid,p_order text,p_canonical uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease; e jumia_order_private.native_oauth_order_effect;
  r jumia_order_private.work_import; items jsonb;
  versions jsonb; stamps jsonb; member_count integer; member_seen text; canonical_version xid;
BEGIN
  IF p_lease IS NULL OR p_canonical IS NULL OR p_order IS NULL OR octet_length(p_order) NOT BETWEEN 1 AND 256 THEN
    RETURN false;
  END IF;
  l:=jumia_order_private.lock_native_oauth_order_lease(p_lease);
  IF l.id IS NULL OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id
      AND w.manifest_attested AND w.verified_lease_id=l.id AND w.overflow_reason IS NULL) THEN RETURN false; END IF;
  SELECT * INTO e FROM jumia_order_private.native_oauth_order_effect WHERE window_id=l.work_window_id AND order_id=p_order
    AND lease_id=l.id AND canonical_id=p_canonical AND merchant_id=l.merchant_id AND integration_id=l.integration_id
    AND shop_id::text=l.shop_id AND environment=l.environment AND family_id=l.oauth_family_id
    AND l.order_countries ? country_code FOR SHARE NOWAIT;
  IF NOT FOUND OR txid_current()-e.recorded_xid NOT BETWEEN 0 AND 2147483647 THEN RETURN false; END IF;
  SELECT m.total_items,m.updated_at_text INTO member_count,member_seen
    FROM jumia_order_private.work_member m WHERE m.window_id=e.window_id AND m.order_id=e.order_id AND m.country_code=e.country_code
    AND pg_relation_filenode(m.tableoid)::text||':'||m.xmin::text||':'||m.ctid::text||':'||m.cmin::text=e.member_stamp FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT x.* INTO r FROM jumia_order_private.work_import x WHERE x.window_id=e.window_id AND x.order_id=e.order_id
    AND x.canonical_id=e.canonical_id AND x.item_count=member_count AND x.recorded_xid=e.recorded_xid
    AND x.input_digest=e.canonical_input_sha256
    AND pg_relation_filenode(x.tableoid)::text||':'||x.xmin::text||':'||x.ctid::text||':'||x.cmin::text=e.work_stamp
    FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT o.xmin INTO canonical_version FROM public.orders o WHERE o.id=e.canonical_id AND o.merchant_id=e.merchant_id
    AND o.external_source='jumia' AND o.external_id COLLATE "C"=e.order_id
    AND o.import_metadata @> jsonb_build_object('platform','jumia','shopId',e.shop_id,'marketplaceKey','oauth',
      'jumiaOrderId',e.order_id,'jumiaUpdatedAt',member_seen,'workIntegrationId',e.integration_id,
      'workOAuthFamilyId',e.family_id,'workCountryCode',e.country_code,'workEnvironment',e.environment)
    AND pg_relation_filenode(o.tableoid)::text||':'||o.xmin::text||':'||o.ctid::text||':'||o.cmin::text=e.canonical_stamp
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  items:=jumia_order_private.native_oauth_effect_items(e.canonical_id,false);
  IF jsonb_array_length(items)<>member_count THEN RETURN false; END IF;
  SELECT jsonb_agg(jsonb_build_array(i.v->0,i.v->1) ORDER BY i.n),jsonb_agg(i.v->2 ORDER BY i.n)
    INTO versions,stamps FROM jsonb_array_elements(items) WITH ORDINALITY i(v,n);
  IF stamps IS DISTINCT FROM e.item_stamps OR r.canonical_xmin IS DISTINCT FROM canonical_version
    OR r.item_versions IS DISTINCT FROM versions THEN RETURN false; END IF;
  PERFORM FROM public.jumia_orders j WHERE j.id=e.cache_id AND j.baci_order_id=e.canonical_id
    AND j.merchant_id=e.merchant_id AND j.jumia_order_id COLLATE "C"=e.order_id
    AND j.jumia_shop_id COLLATE "C"=e.shop_id::text AND j.marketplace_key COLLATE "C"='oauth' AND NOT j.notification_sent
    AND pg_relation_filenode(j.tableoid)::text||':'||j.xmin::text||':'||j.ctid::text||':'||j.cmin::text=e.cache_stamp
    AND jumia_order_private.work_cache_stored_digest(j)=e.cache_sha256 FOR SHARE NOWAIT;
  RETURN FOUND AND (jumia_order_private.lock_native_oauth_order_lease(p_lease)).id IS NOT DISTINCT FROM l.id;
EXCEPTION WHEN data_exception OR lock_not_available OR serialization_failure THEN RETURN false;
END $$;

CREATE FUNCTION jumia_order_private.import_native_oauth_order_member_with_cache(
  p_lease uuid,p_order text,p_listing text,p_projection jsonb,p_items jsonb,p_cache_frame jsonb,p_effect_scope jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  l jumia_order_private.lease; e jumia_order_private.native_oauth_order_effect;
  o public.orders; expected public.jumia_orders; cache_proof record; canonical_version xid;
  member_stamp text; work_stamp text; canonical_stamp text; cache_id uuid; canonical_id uuid; metadata jsonb; full_frame jsonb;
  digest bytea; canonical_digest bytea; items jsonb; versions jsonb; stamps jsonb; country text; item_count integer;
  xid_epoch bigint; expected_items jsonb; stored_items jsonb;
  whitespace text:=U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  strings text[]:=ARRAY['order_number','customer_name','customer_email','customer_phone','shipping_status','payment_status',
    'currency','original_currency','notes','created_at','updated_at','jumia_order_number','jumia_status'];
  money text[]:=ARRAY['total','subtotal','shipping_fee','tax_amount','discount_amount','original_total'];
  columns text[]:=ARRAY['name','price','quantity','line_id','line_extension_amount','fulfillment_data','product_id',
    'image_url','item_description','sellers_item_id'];
  iso text:='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$';
BEGIN
  IF current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR octet_length(p_order) NOT BETWEEN 1 AND 256 OR p_order<>btrim(p_order,whitespace)
    OR octet_length(p_listing)<>74 OR p_listing COLLATE "C" !~ '^v1:sha256:[0-9a-f]{64}$'
    OR jsonb_typeof(p_projection)<>'object' OR octet_length(p_projection::text)>32768
    OR p_projection-(strings||money||ARRAY['shipping_address','expected_item_count'])<>'{}'
    OR EXISTS(SELECT FROM unnest(strings) k WHERE jsonb_typeof(p_projection->k) IS DISTINCT FROM 'string')
    OR EXISTS(SELECT FROM unnest(money) k WHERE jsonb_typeof(p_projection->k) IS DISTINCT FROM 'number'
        OR (p_projection->>k)::numeric NOT BETWEEN 0 AND 99999999.99)
    OR jsonb_typeof(p_items)<>'array' OR octet_length(p_items::text)>524288
    OR jsonb_typeof(p_effect_scope)<>'object' OR octet_length(p_effect_scope::text)>65536
    OR p_effect_scope-ARRAY['shopId','countryCode','itemAuthorities']<>'{}'
    OR jsonb_typeof(p_effect_scope->'shopId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_effect_scope->'countryCode') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_effect_scope->'itemAuthorities') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  country:=p_effect_scope->>'countryCode';
  item_count:=jsonb_array_length(p_items);
  IF item_count NOT BETWEEN 1 AND 128 OR p_projection->'expected_item_count' IS DISTINCT FROM to_jsonb(item_count)
    OR jsonb_array_length(p_effect_scope->'itemAuthorities')<>item_count
    OR EXISTS(SELECT FROM jsonb_array_elements(p_items) WITH ORDINALITY i(v,n) WHERE jsonb_typeof(i.v)<>'object'
      OR NOT i.v ?& columns OR i.v-columns<>'{}' OR i.v->'line_id' IS DISTINCT FROM to_jsonb(i.n)
      OR i.v->'quantity' IS DISTINCT FROM '1'::jsonb OR i.v->'product_id' IS DISTINCT FROM 'null'::jsonb
      OR jsonb_typeof(i.v->'price') IS DISTINCT FROM 'number' OR (i.v->>'price')::numeric NOT BETWEEN 0 AND 99999999.99
      OR i.v->'line_extension_amount' IS DISTINCT FROM i.v->'price'
      OR jsonb_typeof(i.v->'fulfillment_data') IS DISTINCT FROM 'object'
      OR (i.v->'fulfillment_data')-ARRAY['source_platform','jumia_order_item_id','seller_sku','status']<>'{}'
      OR i.v#>'{fulfillment_data,source_platform}' IS DISTINCT FROM '"jumia"'::jsonb
      OR jsonb_typeof(i.v#>'{fulfillment_data,jumia_order_item_id}') IS DISTINCT FROM 'string'
      OR octet_length(i.v#>>'{fulfillment_data,jumia_order_item_id}') NOT BETWEEN 1 AND 256
      OR i.v#>>'{fulfillment_data,jumia_order_item_id}'<>btrim(i.v#>>'{fulfillment_data,jumia_order_item_id}',whitespace)
      OR btrim(i.v->>'name',whitespace)=''
      OR btrim(i.v#>>'{fulfillment_data,status}',whitespace)=''
      OR p_effect_scope->'itemAuthorities'->((i.n-1)::integer) IS DISTINCT FROM jsonb_build_object(
        'orderItemId',i.v#>'{fulfillment_data,jumia_order_item_id}','shopId',p_effect_scope->'shopId','countryCode',country))
    OR item_count<>(SELECT count(DISTINCT (i.v#>>'{fulfillment_data,jumia_order_item_id}') COLLATE "C")
      FROM jsonb_array_elements(p_items) i(v))
    OR jumia_order_private.work_cache_frame_matches(p_projection,p_items,p_cache_frame) IS NOT TRUE
    OR EXISTS(SELECT FROM jsonb_array_elements(p_cache_frame->'items') i(v) WHERE (i.v->>'itemPrice')::numeric>99999999.99)
    OR p_projection->>'created_at' COLLATE "C" !~ iso OR p_projection->>'updated_at' COLLATE "C" !~ iso THEN RETURN NULL; END IF;
  o:=jsonb_populate_record(NULL::public.orders,p_projection);
  IF btrim(o.order_number,whitespace)='' OR btrim(p_projection->>'jumia_order_number',whitespace)=''
    OR btrim(p_projection->>'jumia_status',whitespace)='' OR NOT isfinite(o.created_at) OR NOT isfinite(o.updated_at)
    OR o.shipping_status NOT IN ('pending','processing','shipped','delivered','cancelled','returned')
    OR o.payment_status NOT IN ('unpaid','pending','paid','refunded','failed','cancelled')
    OR o.currency COLLATE "C" !~ '^[A-Z]{3}$' OR o.original_currency IS DISTINCT FROM o.currency THEN RETURN NULL; END IF;
  l:=jumia_order_private.lock_native_oauth_order_lease(p_lease);
  IF l.id IS NULL OR l.shop_id COLLATE "C" IS DISTINCT FROM p_effect_scope->>'shopId' OR (l.order_countries ? country) IS NOT TRUE
    OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id AND w.manifest_attested
      AND w.verified_lease_id=l.id AND w.overflow_reason IS NULL) THEN RETURN NULL; END IF;
  SELECT pg_relation_filenode(m.tableoid)::text||':'||m.xmin::text||':'||m.ctid::text||':'||m.cmin::text
    INTO member_stamp FROM jumia_order_private.work_member m WHERE m.window_id=l.work_window_id AND m.order_id=p_order
    AND m.country_code=country AND m.listing_fingerprint=p_listing AND m.updated_at_text=p_projection->>'updated_at'
    AND m.total_items=item_count FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  digest:=sha256(convert_to(jsonb_build_array(p_listing,p_projection,p_items,p_cache_frame,p_effect_scope)::text,'UTF8'));
  SELECT * INTO e FROM jumia_order_private.native_oauth_order_effect WHERE window_id=l.work_window_id AND order_id=p_order;
  IF FOUND THEN
    IF e.input_sha256 IS DISTINCT FROM digest
      OR NOT jumia_order_private.lock_native_oauth_order_effect(l.id,p_order,e.canonical_id) THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('canonicalId',e.canonical_id,'jumiaOrderId',p_order);
  END IF;
  IF EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order)
    OR EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id COLLATE "C"=p_order)
    OR EXISTS(SELECT FROM public.orders WHERE merchant_id=l.merchant_id AND external_source='jumia' AND external_id COLLATE "C"=p_order)
    OR (SELECT coalesce(sum(r.item_count),0) FROM jumia_order_private.work_import r WHERE r.window_id=l.work_window_id)+item_count>10000
    THEN RETURN NULL; END IF;

  canonical_id:=gen_random_uuid();
  metadata:=jsonb_build_object('platform','jumia','shopId',l.shop_id,'marketplaceKey','oauth','jumiaOrderId',p_order,
    'jumiaOrderNumber',p_projection->'jumia_order_number','jumiaStatus',p_projection->'jumia_status',
    'jumiaUpdatedAt',p_projection->'updated_at','workIntegrationId',l.integration_id,'workOAuthFamilyId',l.oauth_family_id,
    'workCountryCode',country,'workEnvironment',l.environment);
  full_frame:=p_cache_frame||jsonb_build_object('merchant_id',l.merchant_id,'jumia_order_id',p_order,'jumia_shop_id',l.shop_id,
    'marketplace_key','oauth','baci_order_id',canonical_id,'notification_sent',false);
  IF octet_length(full_frame::text)>524288 THEN RETURN NULL; END IF;
  expected:=jsonb_populate_record(NULL::public.jumia_orders,full_frame);

  INSERT INTO public.orders(id,merchant_id,order_number,customer_name,customer_email,customer_phone,shipping_status,payment_status,
    total,subtotal,shipping_fee,tax_amount,discount_amount,currency,original_currency,original_total,source,payment_method,
    notes,shipping_address,tracking_token,created_at,updated_at,external_source,external_id,imported_at,import_metadata)
  VALUES(canonical_id,l.merchant_id,o.order_number,o.customer_name,o.customer_email,o.customer_phone,o.shipping_status,o.payment_status,
    o.total,o.subtotal,o.shipping_fee,o.tax_amount,o.discount_amount,o.currency,o.original_currency,o.original_total,'jumia','jumia',
    o.notes,o.shipping_address,replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),o.created_at,o.updated_at,'jumia',p_order,
    clock_timestamp(),metadata);
  PERFORM public.replace_order_items(canonical_id,p_items,l.merchant_id,true,NULL);
  -- The VAT trigger owns the local breakdown and SQL audit time, but the
  -- canonical tax amount must still match the provider projection exactly.
  SELECT q.xmin,pg_relation_filenode(q.tableoid)::text||':'||q.xmin::text||':'||q.ctid::text||':'||q.cmin::text
    INTO STRICT canonical_version,canonical_stamp FROM public.orders q WHERE q.id=canonical_id AND q.import_metadata=metadata
    AND ROW(q.order_number,q.customer_name,q.customer_email,q.customer_phone,q.shipping_status,q.payment_status,
      q.total,q.subtotal,q.shipping_fee,q.discount_amount,q.currency,q.original_currency,q.original_total,
      q.notes,q.shipping_address,q.created_at) IS NOT DISTINCT FROM
    ROW(o.order_number,o.customer_name,o.customer_email,o.customer_phone,o.shipping_status,o.payment_status,
      o.total,o.subtotal,o.shipping_fee,o.discount_amount,o.currency,o.original_currency,o.original_total,
      o.notes,o.shipping_address,o.created_at)
    AND q.tax_amount=(p_projection->>'tax_amount')::numeric
    AND q.source='jumia' AND q.payment_method='jumia' FOR UPDATE NOWAIT;
  items:=jumia_order_private.native_oauth_effect_items(canonical_id,true);
  IF jsonb_array_length(items)<>item_count THEN RAISE lock_not_available; END IF;
  -- The shared imported-item primitive rounds extension amounts as required by VAT.
  SELECT jsonb_agg((SELECT jsonb_object_agg(j.key,j.value) FROM jsonb_each(to_jsonb(x)) j WHERE j.key=ANY(columns))
    ||jsonb_build_object('line_extension_amount',round(x.line_extension_amount,2)) ORDER BY x.line_id)
    INTO expected_items FROM jsonb_populate_recordset(NULL::public.order_items,p_items) x;
  SELECT jsonb_agg(jsonb_build_array(i.v->0,i.v->1) ORDER BY i.n),jsonb_agg(i.v->2 ORDER BY i.n),
    jsonb_agg(i.v->4 ORDER BY (i.v->>3)::integer)
    INTO versions,stamps,stored_items FROM jsonb_array_elements(items) WITH ORDINALITY i(v,n);
  IF stored_items IS DISTINCT FROM expected_items THEN RAISE lock_not_available; END IF;
  INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_order_number,jumia_shop_id,marketplace_key,status,
    customer_name,customer_phone,shipping_address,items,total_amount,currency,created_at_jumia,baci_order_id,notification_sent)
  VALUES(expected.merchant_id,expected.jumia_order_id,expected.jumia_order_number,expected.jumia_shop_id,expected.marketplace_key,
    expected.status,expected.customer_name,expected.customer_phone,expected.shipping_address,expected.items,expected.total_amount,
    expected.currency,expected.created_at_jumia,canonical_id,false) RETURNING id INTO cache_id;
  SELECT q AS payload,pg_relation_filenode(q.tableoid)::text||':'||q.xmin::text||':'||q.ctid::text||':'||q.cmin::text AS stamp
    INTO STRICT cache_proof FROM public.jumia_orders q WHERE q.id=cache_id FOR SHARE NOWAIT;
  IF jumia_order_private.work_cache_stored_digest(cache_proof.payload) IS DISTINCT FROM
    jumia_order_private.work_cache_stored_digest(expected) THEN RAISE lock_not_available; END IF;

  xid_epoch:=txid_current();
  canonical_digest:=sha256(convert_to(jsonb_build_array(p_projection,p_items)::text,'UTF8'));
  INSERT INTO jumia_order_private.work_import AS r(window_id,order_id,input_digest,canonical_id,canonical_xmin,item_count,item_versions,recorded_xid)
    VALUES(l.work_window_id,p_order,canonical_digest,canonical_id,canonical_version,item_count,versions,xid_epoch)
    RETURNING pg_relation_filenode(r.tableoid)::text||':'||r.xmin::text||':'||r.ctid::text||':'||r.cmin::text INTO work_stamp;
  INSERT INTO jumia_order_private.native_oauth_order_effect(window_id,order_id,lease_id,merchant_id,integration_id,shop_id,environment,
    family_id,country_code,canonical_id,cache_id,input_sha256,canonical_input_sha256,cache_sha256,member_stamp,work_stamp,
    canonical_stamp,cache_stamp,item_stamps,recorded_xid)
  VALUES(l.work_window_id,p_order,l.id,l.merchant_id,l.integration_id,
    l.shop_id::uuid,l.environment,l.oauth_family_id,country,canonical_id,cache_id,digest,canonical_digest,
    jumia_order_private.work_cache_stored_digest(expected),member_stamp,work_stamp,canonical_stamp,cache_proof.stamp,stamps,xid_epoch);
  IF NOT jumia_order_private.lock_native_oauth_order_effect(l.id,p_order,canonical_id) THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('canonicalId',canonical_id,'jumiaOrderId',p_order);
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR no_data_found OR serialization_failure
  THEN RETURN NULL;
END $$;

REVOKE ALL ON TABLE jumia_order_private.native_oauth_order_effect FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
REVOKE ALL ON FUNCTION jumia_order_private.native_oauth_effect_items(uuid,boolean),
  jumia_order_private.lock_native_oauth_order_effect(uuid,text,uuid),
  jumia_order_private.import_native_oauth_order_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
COMMIT;
