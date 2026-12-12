-- Dormant native cache authority: atomically bind the trusted sampled frame to the import.
-- No signer, runtime credential, role grant, or legacy source authority is added.
BEGIN;

CREATE TABLE jumia_order_private.work_cache_frame (
  window_id uuid NOT NULL,
  order_id text COLLATE "C" NOT NULL,
  cache_id uuid NOT NULL,
  tuple_stamp text NOT NULL,
  frame_digest bytea NOT NULL CHECK (octet_length(frame_digest)=32),
  stored_digest bytea NOT NULL CHECK (octet_length(stored_digest)=32),
  PRIMARY KEY (window_id,order_id),
  FOREIGN KEY (window_id,order_id) REFERENCES jumia_order_private.work_import(window_id,order_id)
);
ALTER TABLE jumia_order_private.work_cache_frame ENABLE ROW LEVEL SECURITY;

-- Hash exactly the cache projection after PostgreSQL coercions, including the
-- marker derived from scoped delivery evidence. Never hash unrelated row fields.
CREATE FUNCTION jumia_order_private.work_cache_stored_digest(j public.jumia_orders) RETURNS bytea
LANGUAGE sql STABLE STRICT SET search_path='' SET timezone='UTC' AS $$
  SELECT sha256(convert_to(jsonb_build_array(j.merchant_id,j.jumia_order_id,j.jumia_order_number,j.jumia_shop_id,j.marketplace_key,
    j.status,j.customer_name,j.customer_phone,j.shipping_address,j.items,j.total_amount,j.currency,j.created_at_jumia,
    j.baci_order_id,j.notification_sent)::text,'UTF8'))
$$;

-- The lease already pins the exact canonical and item projection. Compare the
-- provider fields shared by that projection without confusing the raw cache
-- price or full address with the canonical money/address representation.
CREATE FUNCTION jumia_order_private.work_cache_frame_matches(p jsonb,items jsonb,frame jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE addr jsonb; raw_items jsonb; scaled double precision; minor numeric;
BEGIN
  IF jsonb_typeof(frame) IS DISTINCT FROM 'object' OR octet_length(frame::text)>524288
    OR NOT frame ?& ARRAY['jumia_order_number','status','customer_name','customer_phone','shipping_address',
      'items','total_amount','currency','created_at_jumia']
    OR frame-ARRAY['jumia_order_number','status','customer_name','customer_phone','shipping_address',
      'items','total_amount','currency','created_at_jumia']<>'{}'
    OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(items) IS DISTINCT FROM 'array'
    OR jsonb_typeof(frame->'total_amount') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p->'total') IS DISTINCT FROM 'number'
    OR EXISTS(SELECT FROM (VALUES ('jumia_order_number','jumia_order_number'),('status','jumia_status'),
        ('customer_name','customer_name'),('customer_phone','customer_phone'),('currency','currency'),('created_at_jumia','created_at')) x(raw,canonical)
      WHERE jsonb_typeof(frame->x.raw) IS DISTINCT FROM 'string'
        OR frame->x.raw IS DISTINCT FROM p->x.canonical)
  THEN RETURN false; END IF;
  IF (frame->>'total_amount')::numeric NOT BETWEEN 0 AND 99999999.999999999 THEN RETURN false; END IF;
  scaled:=(frame->>'total_amount')::double precision * 100;
  -- Match the adapter's Math.round, including binary floating-point just below a half-cent.
  minor:=floor(scaled)::numeric+CASE WHEN scaled-floor(scaled)>=0.5 THEN 1 ELSE 0 END;
  IF minor/100<>(p->>'total')::numeric THEN RETURN false; END IF;

  addr:=frame->'shipping_address';
  raw_items:=frame->'items';
  IF jsonb_typeof(addr) IS DISTINCT FROM 'object'
    OR NOT addr ?& ARRAY['firstName','lastName','address','city','postalCode','ward','region','countryName']
    OR addr-ARRAY['firstName','lastName','address','city','postalCode','ward','region','countryName']<>'{}'
    OR EXISTS(SELECT FROM jsonb_each(addr) a WHERE jsonb_typeof(a.value) IS DISTINCT FROM 'string')
    OR p->'shipping_address' IS DISTINCT FROM jsonb_build_object('address',addr->'address','address_line1',addr->'address',
      'city',addr->'city','postal_code',addr->'postalCode','state',addr->'region','country',addr->'countryName')
    OR jsonb_typeof(raw_items) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(raw_items) NOT BETWEEN 1 AND 128 OR jsonb_array_length(raw_items)<>jsonb_array_length(items)
    OR EXISTS (SELECT FROM jsonb_array_elements(raw_items) WITH ORDINALITY r(v,n)
      JOIN jsonb_array_elements(items) WITH ORDINALITY i(v,n) USING (n)
      WHERE jsonb_typeof(r.v) IS DISTINCT FROM 'object'
        OR NOT r.v ?& ARRAY['id','product','status','itemPrice','paidPrice']
        OR r.v-ARRAY['id','product','status','itemPrice','paidPrice']<>'{}'
        OR jsonb_typeof(r.v->'id') IS DISTINCT FROM 'string'
        OR jsonb_typeof(r.v->'status') IS DISTINCT FROM 'string'
        OR jsonb_typeof(r.v->'product') IS DISTINCT FROM 'object'
        OR NOT (r.v->'product') ?& ARRAY['name','sellerSku','imageUrl']
        OR (r.v->'product')-ARRAY['name','sellerSku','imageUrl']<>'{}'
        OR jsonb_typeof(r.v#>'{product,name}') IS DISTINCT FROM 'string'
        OR jsonb_typeof(r.v#>'{product,sellerSku}') IS DISTINCT FROM 'string'
        OR jsonb_typeof(r.v#>'{product,imageUrl}') NOT IN ('string','null')
        OR jsonb_typeof(r.v->'itemPrice') IS DISTINCT FROM 'number'
        OR (r.v->>'itemPrice')::numeric<0
        OR jsonb_typeof(r.v->'paidPrice') IS DISTINCT FROM 'number'
        OR (r.v->>'paidPrice')::numeric<0
        OR r.v->'paidPrice' IS DISTINCT FROM i.v->'price'
        OR r.v->'paidPrice' IS DISTINCT FROM i.v->'line_extension_amount'
        OR r.v->'id' IS DISTINCT FROM i.v#>'{fulfillment_data,jumia_order_item_id}'
        OR r.v->'status' IS DISTINCT FROM i.v#>'{fulfillment_data,status}'
        OR r.v#>'{product,name}' IS DISTINCT FROM i.v->'name'
        OR r.v#>'{product,name}' IS DISTINCT FROM i.v->'item_description'
        OR r.v#>'{product,sellerSku}' IS DISTINCT FROM i.v->'sellers_item_id'
        OR r.v#>'{product,sellerSku}' IS DISTINCT FROM i.v#>'{fulfillment_data,seller_sku}'
        OR r.v#>'{product,imageUrl}' IS DISTINCT FROM i.v->'image_url')
  THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

-- Tighten receipt reads for native completion, renewals, and predecessors.
-- A previous native signed write with no bound frame is not trusted history.
CREATE OR REPLACE FUNCTION jumia_order_private.work_cache_receipt(l jumia_order_private.lease,r jumia_order_private.work_import)
RETURNS jumia_order_private.member LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE m jumia_order_private.member;
BEGIN
  SELECT x.* INTO m FROM jumia_order_private.lease history JOIN jumia_order_private.member x ON x.lease_id=history.id
    JOIN jumia_order_private.work_cache_frame f ON f.window_id=history.work_window_id AND f.order_id=x.order_id
      AND f.cache_id=x.cache_id AND f.frame_digest=x.written_digest
    JOIN public.jumia_orders j ON j.id=x.cache_id AND j.xmin=x.cache_xmin AND j.baci_order_id=r.canonical_id
    JOIN jumia_order_private.cache_binding b ON b.cache_id=j.id AND b.merchant_id=l.merchant_id AND b.integration_id=l.integration_id
      AND b.authorization_id=l.authorization_id AND b.environment=l.environment AND b.shop_id=l.shop_id AND b.country_code=l.country_code
      AND b.marketplace_key=l.marketplace_key AND b.order_id=r.order_id AND b.baci_order_id=r.canonical_id
    WHERE history.work_window_id=l.work_window_id AND x.order_id=r.order_id AND x.baci_order_id=r.canonical_id
      AND x.canonical_xmin=r.canonical_xmin AND j.merchant_id=l.merchant_id AND j.jumia_shop_id=l.shop_id
      AND j.marketplace_key=l.marketplace_key AND j.jumia_order_id COLLATE "C"=r.order_id
      AND f.tuple_stamp=pg_relation_filenode(j.tableoid)::text||':'||j.xmin::text||':'||j.ctid::text||':'||j.cmin::text
      AND f.stored_digest=jumia_order_private.work_cache_stored_digest(j)
    ORDER BY x.lease_id LIMIT 1 FOR SHARE OF x,f,j,b NOWAIT;
  IF FOUND THEN RETURN m; END IF;
  IF EXISTS(SELECT FROM jumia_order_private.work_cache_frame WHERE window_id=l.work_window_id AND order_id=r.order_id)
    OR EXISTS(SELECT FROM jumia_order_private.lease history JOIN jumia_order_private.member x ON x.lease_id=history.id
      WHERE history.work_window_id=l.work_window_id AND x.order_id=r.order_id AND x.written_digest IS NOT NULL)
  THEN RAISE lock_not_available; END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.import_work_member_with_cache(
  p_lease uuid,p_order text,p_listing text,p_projection jsonb,p_items jsonb,p_cache_frame jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease; r jumia_order_private.work_import; h jumia_order_private.work_overlap;
  f jumia_order_private.work_cache_frame; m jumia_order_private.member; expected public.jumia_orders; proof record;
  response jsonb; full_frame jsonb; digest bytea; stored bytea; cached uuid;
BEGIN
  IF jumia_order_private.work_cache_frame_matches(p_projection,p_items,p_cache_frame) IS NOT TRUE THEN RETURN NULL; END IF;
  l:=jumia_order_private.lock_work_lease(p_lease);
  IF l.id IS NULL THEN RETURN NULL; END IF;
  response:=jumia_order_private.import_work_member(l.id,p_order,p_listing,p_projection,p_items);
  IF response IS NULL THEN RETURN NULL; END IF;
  -- From here a hold must roll back even a newly created parent and children.
  SELECT * INTO STRICT r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  full_frame:=p_cache_frame||jsonb_build_object('merchant_id',l.merchant_id,'jumia_order_id',p_order,
    'jumia_shop_id',l.shop_id,'marketplace_key',l.marketplace_key,'baci_order_id',r.canonical_id);
  -- Signed readback measures the full payload, including its false marker.
  IF octet_length((full_frame||jsonb_build_object('notification_sent',false))::text)>524288
  THEN RAISE lock_not_available; END IF;
  digest:=sha256(convert_to(full_frame::text,'UTF8'));
  SELECT * INTO f FROM jumia_order_private.work_cache_frame WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF FOUND THEN
    IF f.frame_digest<>digest THEN RAISE lock_not_available; END IF;
    m:=jumia_order_private.work_cache_receipt(l,r);
    IF m.cache_id IS NULL OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
    RETURN response;
  END IF;

  SELECT * INTO h FROM jumia_order_private.work_overlap WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  expected:=jsonb_populate_record(NULL::public.jumia_orders,full_frame||jsonb_build_object('notification_sent',h.cache_id IS NOT NULL));
  IF NOT isfinite(expected.created_at_jumia) THEN RAISE lock_not_available; END IF;
  IF h.cache_id IS NULL THEN
    INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_order_number,jumia_shop_id,marketplace_key,status,
      customer_name,customer_phone,shipping_address,items,total_amount,currency,created_at_jumia,baci_order_id,notification_sent)
      VALUES(expected.merchant_id,expected.jumia_order_id,expected.jumia_order_number,expected.jumia_shop_id,
        expected.marketplace_key,expected.status,expected.customer_name,expected.customer_phone,expected.shipping_address,expected.items,
        expected.total_amount,expected.currency,expected.created_at_jumia,expected.baci_order_id,false)
      RETURNING id INTO cached;
    INSERT INTO jumia_order_private.cache_binding VALUES(cached,l.merchant_id,l.integration_id,l.authorization_id,
      l.environment,l.shop_id,l.marketplace_key,l.country_code,p_order,r.canonical_id);
  ELSE
    IF jumia_order_private.recheck_work_overlap_cache(l,p_order,r.canonical_id) IS NOT TRUE
      OR NOT EXISTS(SELECT FROM public.jumia_orders old JOIN jumia_order_private.work_cache_frame prior
        ON prior.cache_id=old.id AND prior.window_id=h.predecessor_window_id AND prior.order_id=p_order
        WHERE old.id=h.cache_id AND old.xmin=h.cache_xmin
          AND prior.tuple_stamp=pg_relation_filenode(old.tableoid)::text||':'||old.xmin::text||':'||old.ctid::text||':'||old.cmin::text
          AND prior.stored_digest=jumia_order_private.work_cache_stored_digest(old))
    THEN RAISE lock_not_available; END IF;
    UPDATE public.jumia_orders SET jumia_order_number=expected.jumia_order_number,status=expected.status,
      customer_name=expected.customer_name,customer_phone=expected.customer_phone,shipping_address=expected.shipping_address,
      items=expected.items,total_amount=expected.total_amount,currency=expected.currency,created_at_jumia=expected.created_at_jumia,
      notification_sent=true WHERE id=h.cache_id AND xmin=h.cache_xmin RETURNING id INTO cached;
  END IF;
  SELECT q AS payload,q.xmin AS version,pg_relation_filenode(q.tableoid)::text||':'||q.xmin::text||':'||q.ctid::text||':'||q.cmin::text AS stamp
    INTO proof FROM public.jumia_orders q WHERE q.id=cached FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  stored:=jumia_order_private.work_cache_stored_digest(expected);
  IF stored IS DISTINCT FROM jumia_order_private.work_cache_stored_digest(proof.payload) THEN RAISE lock_not_available; END IF;
  INSERT INTO jumia_order_private.work_cache_frame VALUES(l.work_window_id,p_order,cached,proof.stamp,digest,stored);
  UPDATE jumia_order_private.member SET written_digest=digest,cache_id=cached,cache_xmin=proof.version
    WHERE lease_id=l.id AND order_id=p_order AND baci_order_id=r.canonical_id AND written_digest IS NULL;
  IF NOT FOUND OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN response;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available OR no_data_found THEN RETURN NULL;
END $$;

-- Preserve the original claim contract and legacy behavior. A native signed
-- call may only acknowledge the independently bound physical cache; it cannot
-- create a receipt. This check takes no pre-lease locks (the public writers
-- subsequently lock and validate the exact parent, children, and cache).
CREATE OR REPLACE FUNCTION jumia_order_private.allowed(p_op text,p_lease uuid,p_env text,p_order text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c jsonb; h jsonb; t numeric:=extract(epoch FROM clock_timestamp());
BEGIN
  IF session_user<>'authenticator' OR current_setting('role')<>'jumia_order_scheduler'
    OR current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('request.method',true) COLLATE "C" IS DISTINCT FROM 'POST' THEN RETURN false; END IF;
  h:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}');
  IF jsonb_typeof(h) IS DISTINCT FROM 'object' OR EXISTS (SELECT FROM jsonb_each(h) x WHERE lower(x.key COLLATE "C")='prefer'
    AND (jsonb_typeof(x.value)<>'string' OR lower((x.value #>> '{}') COLLATE "C") ~ '(^|[^[:alnum:]_])tx([^[:alnum:]_]|$)')) THEN RETURN false; END IF;
  c:=current_setting('request.jwt.claims',true)::jsonb;
  RETURN (jsonb_typeof(c)='object' AND (c->>'role') COLLATE "C"='jumia_order_scheduler'
    AND (c->>'aud') COLLATE "C"='jumia-order-storage' AND (c->>'operation') COLLATE "C"=p_op
    AND (c->>'lease') COLLATE "C"=p_lease::text AND (c->>'environment') COLLATE "C"=p_env
    AND (p_op IN ('cache','notification_claim','notification_confirm') AND jsonb_typeof(c->'order_id')='string' AND (c->>'order_id') COLLATE "C"=p_order
      OR p_op='finish' AND NOT c ? 'order_id' AND p_order IS NULL)
    AND jsonb_typeof(c->'iat')='number' AND jsonb_typeof(c->'exp')='number'
    AND (c->>'iat') COLLATE "C" ~ '^[1-9][0-9]{0,10}$' AND (c->>'exp') COLLATE "C" ~ '^[1-9][0-9]{0,10}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15
    AND (p_op='finish' OR NOT EXISTS(SELECT FROM jumia_order_private.lease l WHERE l.id=p_lease AND l.work_window_id IS NOT NULL)
      OR EXISTS(SELECT FROM jumia_order_private.lease l JOIN jumia_order_private.member m ON m.lease_id=l.id AND m.order_id=p_order
        JOIN jumia_order_private.work_cache_frame f ON f.window_id=l.work_window_id AND f.order_id=m.order_id
          AND f.cache_id=m.cache_id AND f.frame_digest=m.written_digest
        JOIN public.jumia_orders j ON j.id=f.cache_id AND j.xmin=m.cache_xmin
        WHERE l.id=p_lease AND l.environment=p_env
          AND f.tuple_stamp=pg_relation_filenode(j.tableoid)::text||':'||j.xmin::text||':'||j.ctid::text||':'||j.cmin::text
          AND f.stored_digest=jumia_order_private.work_cache_stored_digest(j)))) IS TRUE;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

REVOKE ALL ON TABLE jumia_order_private.work_cache_frame FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
REVOKE ALL ON FUNCTION jumia_order_private.work_cache_stored_digest(public.jumia_orders),
  jumia_order_private.work_cache_frame_matches(jsonb,jsonb,jsonb),
  jumia_order_private.import_work_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
COMMIT;
