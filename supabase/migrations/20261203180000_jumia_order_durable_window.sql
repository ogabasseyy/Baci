-- Dormant owner-only bridge. No signer, role grant, provider transport, or schedule.
BEGIN;

CREATE TABLE jumia_order_private.work_window (
  id uuid PRIMARY KEY,
  integration_id uuid NOT NULL,
  active_lease_id uuid NOT NULL UNIQUE,
  lower_cursor timestamptz NOT NULL CHECK (isfinite(lower_cursor) AND lower_cursor=date_trunc('second',lower_cursor)),
  manifest_attested boolean NOT NULL DEFAULT false,
  verified_lease_id uuid CHECK (verified_lease_id=active_lease_id),
  overflow_reason text COLLATE "C" CHECK (overflow_reason IN ('manifest_limit','item_budget')),
  superseded_by uuid REFERENCES jumia_order_private.work_window(id) DEFERRABLE INITIALLY DEFERRED,
  finished_at timestamptz,
  CHECK (finished_at IS NULL OR superseded_by IS NULL),
  CHECK (verified_lease_id IS NULL OR (overflow_reason IS NULL AND superseded_by IS NULL))
);
CREATE UNIQUE INDEX jumia_order_one_live_work_window ON jumia_order_private.work_window(integration_id)
  WHERE finished_at IS NULL AND superseded_by IS NULL;
CREATE UNIQUE INDEX jumia_order_work_successor ON jumia_order_private.work_window(superseded_by) WHERE superseded_by IS NOT NULL;

ALTER TABLE jumia_order_private.lease ADD COLUMN work_window_id uuid REFERENCES jumia_order_private.work_window(id);
CREATE INDEX jumia_order_work_lease_window ON jumia_order_private.lease(work_window_id) WHERE work_window_id IS NOT NULL;
-- The older public cursor API does not prove child revisions. It must never
-- be able to finish a lease issued by this bridge, including an empty window.
ALTER TABLE jumia_order_private.lease ADD CONSTRAINT jumia_work_window_private_finish CHECK (work_window_id IS NULL OR NOT page_complete);

CREATE TABLE jumia_order_private.work_member (
  window_id uuid NOT NULL REFERENCES jumia_order_private.work_window(id),
  order_id text COLLATE "C" NOT NULL CHECK (octet_length(order_id) BETWEEN 1 AND 256 AND order_id=btrim(order_id)),
  updated_at_text text COLLATE "C" NOT NULL CHECK (octet_length(updated_at_text) BETWEEN 1 AND 256),
  listing_fingerprint text COLLATE "C" NOT NULL CHECK (listing_fingerprint ~ '^v1:sha256:[0-9a-f]{64}$' AND length(listing_fingerprint)=74),
  total_items integer NOT NULL CHECK (total_items BETWEEN 1 AND 128),
  PRIMARY KEY (window_id,order_id)
);
CREATE TABLE jumia_order_private.work_import (
  window_id uuid NOT NULL,
  order_id text COLLATE "C" NOT NULL,
  input_digest bytea NOT NULL CHECK (octet_length(input_digest)=32),
  canonical_id uuid NOT NULL,
  canonical_xmin xid NOT NULL,
  item_count integer NOT NULL CHECK (item_count BETWEEN 1 AND 128),
  item_versions jsonb NOT NULL CHECK (jsonb_typeof(item_versions)='array' AND jsonb_array_length(item_versions)=item_count),
  recorded_xid bigint NOT NULL,
  PRIMARY KEY (window_id,order_id),
  FOREIGN KEY (window_id,order_id) REFERENCES jumia_order_private.work_member(window_id,order_id)
);
ALTER TABLE jumia_order_private.work_window ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.work_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.work_import ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION jumia_order_private.work_scope_live(l jumia_order_private.lease) RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE deadline timestamptz:=jumia_order_private.lock_scope(l); sampled timestamptz:=clock_timestamp();
BEGIN
  RETURN deadline IS NOT NULL AND sampled>=l.opened_at AND sampled<deadline;
END $$;

CREATE FUNCTION jumia_order_private.open_work_window(
  p_integration uuid,p_environment text,p_upper timestamptz,p_expires timestamptz
) RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease; at_time timestamptz:=clock_timestamp();
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR NOT isfinite(p_upper) OR NOT isfinite(p_expires)
    OR p_environment NOT IN ('staging','production') OR p_upper<>date_trunc('second',p_upper)
    OR p_upper>at_time OR p_expires<=at_time OR p_expires>at_time+interval '5 minutes' THEN RETURN NULL; END IF;
  -- No OAuth marker, sibling or unverified family confers an operational grant.
  SELECT gen_random_uuid(),i.merchant_id,i.id,a.id,p_environment,i.shop_id,i.marketplace_key,i.country_code,
    a.rotation_version,i.xmin,a.xmin,i.last_sync_at,i.sync_config,p_upper,at_time,p_expires,false,'open',NULL::uuid
    INTO l FROM public.marketplace_integrations i JOIN public.jumia_authorizations a ON a.id=i.jumia_authorization_id AND a.merchant_id=i.merchant_id
    WHERE i.id=p_integration AND i.platform='jumia' AND i.is_active AND i.connection_method='self_authorization'
      AND i.country_code='NG' AND lower(i.shop_id COLLATE "C") NOT IN ('default','oauth')
      AND lower(i.marketplace_key COLLATE "C") NOT IN ('default','oauth') AND i.last_sync_at IS NOT NULL
      AND isfinite(i.last_sync_at) AND p_upper>i.last_sync_at AND p_upper<=i.last_sync_at+interval '1 day';
  IF NOT FOUND OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RETURN NULL; END IF;
  l.work_window_id:=l.id;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(l.id,l.integration_id,l.id,date_trunc('second',greatest('epoch'::timestamptz,l.prior_cursor-interval '10 minutes')));
  INSERT INTO jumia_order_private.lease SELECT (l).*;
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN l.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.renew_work_window(p_window uuid,p_old_lease uuid,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease; at_time timestamptz:=clock_timestamp();
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR NOT isfinite(p_expires)
    OR p_expires<=at_time OR p_expires>at_time+interval '5 minutes' THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_order_private.work_window WHERE id=p_window AND active_lease_id=p_old_lease
    AND finished_at IS NULL AND superseded_by IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_old_lease AND work_window_id=p_window FOR UPDATE NOWAIT;
  IF NOT FOUND OR l.state='finished' OR (l.state='open' AND at_time<l.expires_at) THEN RETURN NULL; END IF;
  l.id:=gen_random_uuid(); l.opened_at:=at_time; l.expires_at:=p_expires; l.state:='open';
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RETURN NULL; END IF;
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=p_old_lease;
  INSERT INTO jumia_order_private.lease SELECT (l).*;
  UPDATE jumia_order_private.work_window SET active_lease_id=l.id,verified_lease_id=NULL,overflow_reason=NULL WHERE id=p_window;
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN l.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.lock_work_lease(p_lease uuid) RETURNS jumia_order_private.lease
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE w jumia_order_private.work_window; l jumia_order_private.lease;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE active_lease_id=p_lease
    AND finished_at IS NULL AND superseded_by IS NULL FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease AND work_window_id=w.id AND integration_id=w.integration_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN l;
END $$;

-- A fresh, exact overflow observation can shrink only the upper bound. Old
-- windows and their manifests stay retained, but their leases never revive.
CREATE FUNCTION jumia_order_private.contract_work_window(p_lease uuid,p_upper timestamptz,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE old_lease jumia_order_private.lease; successor jumia_order_private.lease; w jumia_order_private.work_window;
  at_time timestamptz:=clock_timestamp();
BEGIN
  IF NOT isfinite(p_upper) OR p_upper<>date_trunc('second',p_upper) OR NOT isfinite(p_expires)
    OR p_expires<=at_time OR p_expires>at_time+interval '5 minutes' THEN RETURN NULL; END IF;
  old_lease:=jumia_order_private.lock_work_lease(p_lease);
  IF old_lease.id IS NULL OR p_upper<=old_lease.prior_cursor OR p_upper>=old_lease.upper_cursor THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE id=old_lease.work_window_id;
  IF w.overflow_reason IS NULL OR EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=w.id)
    OR EXISTS(SELECT FROM jumia_order_private.lease history JOIN jumia_order_private.member m ON m.lease_id=history.id
      WHERE history.work_window_id=w.id) THEN RETURN NULL; END IF;
  successor:=old_lease;
  successor.id:=gen_random_uuid(); successor.work_window_id:=successor.id;
  successor.upper_cursor:=p_upper; successor.opened_at:=at_time; successor.expires_at:=p_expires;
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=old_lease.id;
  UPDATE jumia_order_private.work_window SET superseded_by=successor.id,verified_lease_id=NULL WHERE id=w.id;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(successor.id,successor.integration_id,successor.id,w.lower_cursor);
  INSERT INTO jumia_order_private.lease SELECT (successor).*;
  IF jumia_order_private.work_scope_live(old_lease) IS NOT TRUE OR jumia_order_private.work_scope_live(successor) IS NOT TRUE
    THEN RAISE lock_not_available; END IF;
  RETURN successor.id;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

-- The parent lock conflicts with the KEY SHARE acquired by the immediate FK
-- on insertion/reparenting. Only then take a fresh statement snapshot of the
-- complete indexed child set and share-lock its actual physical tuples.
CREATE FUNCTION jumia_order_private.work_item_versions(p_canonical uuid) RETURNS jsonb
LANGUAGE sql VOLATILE STRICT SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_array(t.id,t.xmin::text) ORDER BY t.id),'[]'::jsonb)
  FROM (SELECT c.id,c.xmin FROM public.order_items c WHERE c.order_id=p_canonical ORDER BY c.id LIMIT 129 FOR SHARE NOWAIT) t
$$;

CREATE FUNCTION jumia_order_private.verify_work_import(l jumia_order_private.lease,r jumia_order_private.work_import)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
BEGIN
  IF l.work_window_id IS DISTINCT FROM r.window_id OR txid_current()-r.recorded_xid NOT BETWEEN 0 AND 2147483647 THEN RETURN false; END IF;
  PERFORM 1 FROM public.orders o WHERE o.id=r.canonical_id AND o.xmin=r.canonical_xmin AND o.merchant_id=l.merchant_id
    AND o.external_source='jumia' AND o.external_id COLLATE "C"=r.order_id
    AND o.import_metadata @> jsonb_build_object('platform','jumia','shopId',l.shop_id,'marketplaceKey',l.marketplace_key,
      'jumiaOrderId',r.order_id,'workIntegrationId',l.integration_id,'workAuthorizationId',l.authorization_id,'workEnvironment',l.environment)
    FOR UPDATE NOWAIT;
  RETURN FOUND AND jumia_order_private.work_item_versions(r.canonical_id)=r.item_versions;
END $$;

-- Existing signed cache/notification RPCs retain their ACLs. On a durable
-- lease their writes must additionally pin the exact import-time child set.
CREATE FUNCTION jumia_order_private.guard_work_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE lease_key uuid; l jumia_order_private.lease; r jumia_order_private.work_import;
BEGIN
  IF TG_TABLE_NAME='member' THEN lease_key:=NEW.lease_id;
  ELSE lease_key:=NEW.attempt_lease_id; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=lease_key;
  IF l.work_window_id IS NULL THEN RETURN NEW; END IF;
  IF l.state<>'open' OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id
      AND w.active_lease_id=l.id AND w.verified_lease_id=l.id AND w.finished_at IS NULL AND w.superseded_by IS NULL)
    THEN RAISE lock_not_available; END IF;
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=NEW.order_id
    AND canonical_id=NEW.baci_order_id FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  IF TG_TABLE_NAME='member' THEN
    IF NEW.canonical_xmin IS DISTINCT FROM r.canonical_xmin THEN RAISE lock_not_available; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER jumia_guard_work_cache_stamp BEFORE INSERT OR UPDATE ON jumia_order_private.member
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_work_receipt();
CREATE TRIGGER jumia_guard_work_delivery BEFORE INSERT OR UPDATE ON jumia_order_private.notification_receipt
  FOR EACH ROW EXECUTE FUNCTION jumia_order_private.guard_work_receipt();

-- An intact cache is a physical receipt from this exact durable window.
CREATE FUNCTION jumia_order_private.work_cache_receipt(l jumia_order_private.lease,r jumia_order_private.work_import)
RETURNS jumia_order_private.member LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE m jumia_order_private.member;
BEGIN
  SELECT x.* INTO m FROM jumia_order_private.lease history JOIN jumia_order_private.member x ON x.lease_id=history.id
    JOIN public.jumia_orders j ON j.id=x.cache_id AND j.xmin=x.cache_xmin AND j.baci_order_id=r.canonical_id
    JOIN jumia_order_private.cache_binding b ON b.cache_id=j.id AND b.merchant_id=l.merchant_id AND b.integration_id=l.integration_id
      AND b.authorization_id=l.authorization_id AND b.environment=l.environment AND b.shop_id=l.shop_id AND b.country_code=l.country_code
      AND b.marketplace_key=l.marketplace_key AND b.order_id=r.order_id AND b.baci_order_id=r.canonical_id
    WHERE history.work_window_id=l.work_window_id AND x.order_id=r.order_id AND x.baci_order_id=r.canonical_id
      AND x.canonical_xmin=r.canonical_xmin AND x.written_digest IS NOT NULL AND j.merchant_id=l.merchant_id
      AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key AND j.jumia_order_id COLLATE "C"=r.order_id
    ORDER BY x.lease_id LIMIT 1 FOR SHARE OF x,j,b NOWAIT;
  IF FOUND THEN RETURN m; END IF;
  IF EXISTS(SELECT FROM jumia_order_private.lease history JOIN jumia_order_private.member x ON x.lease_id=history.id
    WHERE history.work_window_id=l.work_window_id AND x.order_id=r.order_id AND x.written_digest IS NOT NULL)
    THEN RAISE lock_not_available; END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.work_member_status(l jumia_order_private.lease,p_order text) RETURNS text
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' AS $$
DECLARE r jumia_order_private.work_import; m jumia_order_private.member; n jumia_order_private.notification_receipt;
BEGIN
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN 'pending'; END IF;
  IF jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  m:=jumia_order_private.work_cache_receipt(l,r);
  SELECT * INTO n FROM jumia_order_private.notification_receipt WHERE environment=l.environment AND merchant_id=l.merchant_id
    AND shop_id=l.shop_id AND marketplace_key=l.marketplace_key AND order_id=p_order FOR SHARE NOWAIT;
  IF NOT FOUND THEN
    IF m.cache_id IS NOT NULL AND EXISTS (SELECT FROM public.jumia_orders WHERE id=m.cache_id AND notification_sent IS TRUE)
      THEN RAISE lock_not_available; END IF;
    RETURN 'pending';
  END IF;
  IF m.cache_id IS NULL OR n.baci_order_id<>r.canonical_id OR n.delivered_at IS NULL OR n.delivered_at>clock_timestamp()
    THEN RAISE lock_not_available; END IF;
  RETURN 'completed';
END $$;

CREATE FUNCTION jumia_order_private.attest_work_window(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease; w jumia_order_private.work_window; v_members jsonb; response jsonb;
  supplied integer; min_items numeric; max_items numeric; total_items numeric; over_limit text;
BEGIN
  IF jsonb_typeof(p_request)<>'object' OR octet_length(p_request::text)>1048576
    OR NOT (p_request ?& ARRAY['leaseId','credentialVersion','scope','priorCursor','updatedAfter','updatedBefore','members'])
    OR p_request-ARRAY['leaseId','credentialVersion','scope','priorCursor','updatedAfter','updatedBefore','members']<>'{}'::jsonb
    THEN RETURN NULL; END IF;
  l:=jumia_order_private.lock_work_lease((p_request->>'leaseId')::uuid);
  IF l.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO w FROM jumia_order_private.work_window WHERE id=l.work_window_id;
  IF p_request->'leaseId' IS DISTINCT FROM to_jsonb(l.id::text)
    OR p_request->'credentialVersion' IS DISTINCT FROM to_jsonb(l.revision::text)
    OR p_request->'scope' IS DISTINCT FROM jsonb_build_object('merchantId',l.merchant_id,'integrationId',l.integration_id,'shopId',l.shop_id,
      'countryCode',l.country_code,'marketplaceKey',l.marketplace_key,'authorizationId',l.authorization_id,'environment',l.environment)
    OR jsonb_typeof(p_request->'priorCursor') IS DISTINCT FROM 'string' OR octet_length(p_request->>'priorCursor') NOT BETWEEN 1 AND 256
    OR (p_request->>'priorCursor')::timestamptz IS DISTINCT FROM l.prior_cursor
    OR p_request->'updatedAfter' IS DISTINCT FROM to_jsonb(to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    OR p_request->'updatedBefore' IS DISTINCT FROM to_jsonb(to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    THEN RETURN NULL; END IF;
  v_members:=p_request->'members';
  IF jsonb_typeof(v_members)<>'array' OR jsonb_array_length(v_members)>1001 THEN RETURN NULL; END IF;
  supplied:=jsonb_array_length(v_members);
  IF EXISTS(SELECT FROM jsonb_array_elements(v_members) x(value) WHERE jsonb_typeof(x.value)<>'object'
      OR NOT (x.value ?& ARRAY['orderId','updatedAt','listingFingerprint','totalItems'])
      OR x.value-ARRAY['orderId','updatedAt','listingFingerprint','totalItems']<>'{}'::jsonb
      OR jsonb_typeof(x.value->'orderId')<>'string' OR jsonb_typeof(x.value->'updatedAt')<>'string'
      OR jsonb_typeof(x.value->'listingFingerprint')<>'string'
      OR jsonb_typeof(x.value->'totalItems')<>'number' OR (x.value->>'totalItems') COLLATE "C" !~ '^(0|[1-9][0-9]{0,15})$'
      OR (x.value->>'totalItems')::numeric>9007199254740991
      OR octet_length(x.value->>'orderId') NOT BETWEEN 1 AND 256 OR x.value->>'orderId'<>btrim(x.value->>'orderId')
      OR octet_length(x.value->>'updatedAt') NOT BETWEEN 1 AND 256
      OR (x.value->>'updatedAt') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
      OR (x.value->>'listingFingerprint') COLLATE "C" !~ '^v1:sha256:[0-9a-f]{64}$')
    OR supplied<>(SELECT count(DISTINCT (x.value->>'orderId') COLLATE "C") FROM jsonb_array_elements(v_members) x(value)) THEN RETURN NULL; END IF;
  -- Compare exact whole-second bounds before PostgreSQL rounds fractional
  -- timestamps; exact provider evidence is retained as text on both paths.
  IF EXISTS(SELECT FROM jsonb_array_elements(v_members) x(value)
    CROSS JOIN LATERAL (SELECT regexp_replace(x.value->>'updatedAt','\.[0-9]+','')::timestamptz AS sec) t
    WHERE t.sec NOT BETWEEN w.lower_cursor AND l.upper_cursor OR (t.sec=l.upper_cursor AND (x.value->>'updatedAt') ~ '\.[0-9]*[1-9]')) THEN RETURN NULL; END IF;
  SELECT min(n),max(n),sum(n) INTO min_items,max_items,total_items
    FROM (SELECT (x.value->>'totalItems')::numeric AS n FROM jsonb_array_elements(v_members) x(value)) tally;
  over_limit:=CASE WHEN supplied=1001 THEN 'manifest_limit' WHEN min_items<1 OR max_items>128 THEN 'member_item_limit'
    WHEN total_items>10000 THEN 'item_budget' END;
  IF over_limit IS NOT NULL THEN
    UPDATE jumia_order_private.work_window SET verified_lease_id=NULL,
      overflow_reason=CASE WHEN over_limit<>'member_item_limit' THEN over_limit END WHERE id=w.id;
    IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
    RETURN jsonb_build_object('status','held','reason',over_limit);
  END IF;
  IF w.manifest_attested THEN
    IF supplied<>(SELECT count(*) FROM jumia_order_private.work_member WHERE window_id=w.id)
      OR supplied<>(SELECT count(*) FROM jsonb_array_elements(v_members) x(value) JOIN jumia_order_private.work_member m
        ON m.window_id=w.id AND m.order_id=(x.value->>'orderId') COLLATE "C" AND m.updated_at_text=x.value->>'updatedAt'
          AND m.listing_fingerprint=x.value->>'listingFingerprint' AND m.total_items=(x.value->>'totalItems')::integer) THEN
      UPDATE jumia_order_private.work_window SET verified_lease_id=NULL,overflow_reason=NULL WHERE id=w.id;
      RETURN NULL;
    END IF;
  ELSE
    INSERT INTO jumia_order_private.work_member(window_id,order_id,updated_at_text,listing_fingerprint,total_items)
      SELECT w.id,x.value->>'orderId',x.value->>'updatedAt',x.value->>'listingFingerprint',(x.value->>'totalItems')::integer
      FROM jsonb_array_elements(v_members) x(value);
  END IF;
  IF (SELECT coalesce(sum(item_count),0) FROM jumia_order_private.work_import WHERE window_id=w.id)>10000 THEN RAISE lock_not_available; END IF;
  -- Lock receipts in stable order, but emit the exact input order for Web.
  SELECT coalesce(jsonb_agg(q.value||jsonb_build_object('status',q.verdict) ORDER BY q.ordinality),'[]'::jsonb) INTO response
    FROM (SELECT a.*,jumia_order_private.work_member_status(l,a.value->>'orderId') AS verdict
      FROM jsonb_array_elements(v_members) WITH ORDINALITY a(value,ordinality) ORDER BY (a.value->>'orderId') COLLATE "C") q;
  UPDATE jumia_order_private.work_window SET manifest_attested=true,verified_lease_id=l.id,overflow_reason=NULL WHERE id=w.id;
  IF jumia_order_private.work_scope_live(l) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN p_request||jsonb_build_object('status','ready','members',response);
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.import_work_member(p_lease uuid,p_order text,p_listing text,p_projection jsonb,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  l jumia_order_private.lease; m jumia_order_private.work_member; r jumia_order_private.work_import;
  current_cache jumia_order_private.member; o public.orders; input_digest bytea; item_count integer;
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
    OR item_count<>(SELECT count(DISTINCT (i.value#>>'{fulfillment_data,jumia_order_item_id}') COLLATE "C") FROM jsonb_array_elements(p_items) i(value))
    THEN RETURN NULL; END IF;
  l:=jumia_order_private.lock_work_lease(p_lease);
  IF l.id IS NULL OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id AND w.verified_lease_id=l.id)
    THEN RETURN NULL; END IF;
  SELECT * INTO m FROM jumia_order_private.work_member WHERE window_id=l.work_window_id AND order_id=p_order
    AND listing_fingerprint=p_listing AND updated_at_text=p_projection->>'updated_at' AND total_items=item_count FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  input_digest:=sha256(convert_to(jsonb_build_array(p_projection,p_items)::text,'UTF8'));
  SELECT * INTO r FROM jumia_order_private.work_import WHERE window_id=l.work_window_id AND order_id=p_order FOR SHARE NOWAIT;
  IF FOUND THEN
    IF input_digest<>r.input_digest OR jumia_order_private.verify_work_import(l,r) IS NOT TRUE THEN RETURN NULL; END IF;
    -- Includes the unknown-delivery hold, even if a previous attestation
    -- preceded that notification claim.
    PERFORM jumia_order_private.work_member_status(l,p_order);
    current_cache:=jumia_order_private.work_cache_receipt(l,r);
  ELSE
    IF EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id COLLATE "C"=p_order)
      OR EXISTS(SELECT FROM public.orders WHERE merchant_id=l.merchant_id AND external_source='jumia' AND external_id COLLATE "C"=p_order)
      OR EXISTS(SELECT FROM jumia_order_private.notification_receipt WHERE environment=l.environment AND merchant_id=l.merchant_id
        AND shop_id=l.shop_id AND marketplace_key=l.marketplace_key AND order_id=p_order) THEN RETURN NULL; END IF;
    IF (SELECT coalesce(sum(x.item_count),0) FROM jumia_order_private.work_import x WHERE window_id=l.work_window_id)+item_count>10000 THEN RETURN NULL; END IF;
    o:=jsonb_populate_record(NULL::public.orders,p_projection);
    IF o.order_number IS NULL OR btrim(o.order_number)='' OR NOT isfinite(o.created_at) OR NOT isfinite(o.updated_at)
      OR o.shipping_status IS NULL OR o.shipping_status NOT IN ('pending','processing','shipped','delivered','cancelled','returned')
      OR o.payment_status IS NULL OR o.payment_status NOT IN ('unpaid','pending','paid','refunded','failed','cancelled')
      OR jsonb_typeof(o.shipping_address) IS DISTINCT FROM 'object' OR o.currency COLLATE "C" !~ '^[A-Z]{3}$'
      OR EXISTS (SELECT FROM unnest(ARRAY[o.total,o.subtotal,o.shipping_fee,o.tax_amount,o.discount_amount,o.original_total]) money
        WHERE money IS NULL OR money<0 OR money>99999999.99) THEN RETURN NULL; END IF;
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
    -- No broad client fallback: the already authorized owner transaction can
    -- reuse the existing item primitive; this new-parent path never patches fulfillment status.
    PERFORM public.replace_order_items(r.canonical_id,p_items,l.merchant_id,true,NULL);
    SELECT xmin INTO r.canonical_xmin FROM public.orders WHERE id=r.canonical_id FOR UPDATE NOWAIT;
    r.item_versions:=jumia_order_private.work_item_versions(r.canonical_id);
    IF jsonb_array_length(r.item_versions)<>item_count THEN RAISE lock_not_available; END IF;
    INSERT INTO jumia_order_private.work_import(window_id,order_id,input_digest,canonical_id,canonical_xmin,item_count,item_versions,recorded_xid)
      VALUES(l.work_window_id,p_order,input_digest,r.canonical_id,r.canonical_xmin,item_count,r.item_versions,txid_current());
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

CREATE FUNCTION jumia_order_private.finish_work_window(p_lease uuid,p_upper timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE STRICT SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE l jumia_order_private.lease; row_member record; deadline timestamptz;
BEGIN
  l:=jumia_order_private.lock_work_lease(p_lease);
  IF l.id IS NULL OR l.upper_cursor IS DISTINCT FROM p_upper OR NOT EXISTS(SELECT FROM jumia_order_private.work_window w
    WHERE w.id=l.work_window_id AND w.manifest_attested AND w.verified_lease_id=l.id) THEN RETURN false; END IF;
  IF (SELECT count(*) FROM jumia_order_private.work_member WHERE window_id=l.work_window_id)>1000
    OR (SELECT coalesce(sum(item_count),0) FROM jumia_order_private.work_import WHERE window_id=l.work_window_id)>10000 THEN RETURN false; END IF;
  FOR row_member IN SELECT order_id FROM jumia_order_private.work_member WHERE window_id=l.work_window_id ORDER BY order_id LOOP
    IF jumia_order_private.work_member_status(l,row_member.order_id) IS DISTINCT FROM 'completed' THEN RETURN false; END IF;
  END LOOP;
  deadline:=jumia_order_private.lock_scope(l);
  IF deadline IS NULL OR clock_timestamp()>=deadline THEN RETURN false; END IF;
  UPDATE public.marketplace_integrations SET last_sync_at=l.upper_cursor,sync_error=NULL,sync_config=l.prior_config-'jumia_full_failure'
    WHERE id=l.integration_id AND merchant_id=l.merchant_id AND xmin=l.integration_xmin AND last_sync_at=l.prior_cursor
      AND sync_config=l.prior_config;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  UPDATE jumia_order_private.lease SET state='finished' WHERE id=l.id;
  UPDATE jumia_order_private.work_window SET finished_at=clock_timestamp() WHERE id=l.work_window_id;
  IF clock_timestamp()<l.opened_at OR clock_timestamp()>=deadline
    OR private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN false;
END $$;

REVOKE ALL ON ALL TABLES IN SCHEMA jumia_order_private FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_order_private FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
COMMIT;
