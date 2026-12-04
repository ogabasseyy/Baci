-- Dormant, order-only storage. No lease issuer, manifest attester, signer,
-- credential reader, schedule, canonical writer or notification permission.
BEGIN;
CREATE ROLE jumia_order_scheduler NOLOGIN NOINHERIT;
GRANT jumia_order_scheduler TO authenticator WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO jumia_order_scheduler;

CREATE SCHEMA jumia_order_private;
REVOKE ALL ON SCHEMA jumia_order_private FROM PUBLIC, anon, authenticated, service_role, authenticator, jumia_order_scheduler;
-- A future trusted issuer must establish the environment/connection, snapshot
-- both current physical row revisions, select a bounded upper cursor and
-- uniquely identify this shop's orders. Caller-supplied integration metadata
-- is not proof. No role in this migration may issue or attest anything.
CREATE TABLE jumia_order_private.lease (
  id uuid PRIMARY KEY,
  merchant_id uuid NOT NULL, integration_id uuid NOT NULL, authorization_id uuid NOT NULL,
  environment text COLLATE "C" NOT NULL CHECK(environment IN ('production','staging')),
  shop_id text COLLATE "C" NOT NULL CHECK(shop_id=btrim(shop_id) AND octet_length(shop_id) BETWEEN 1 AND 256 AND lower(shop_id)<>'oauth'),
  marketplace_key text COLLATE "C" NOT NULL CHECK(marketplace_key=btrim(marketplace_key) AND octet_length(marketplace_key) BETWEEN 1 AND 256 AND lower(marketplace_key)<>'default'),
  country_code text COLLATE "C" NOT NULL CHECK(country_code='NG'),
  revision bigint NOT NULL CHECK(revision>0), integration_xmin xid NOT NULL, grant_xmin xid NOT NULL,
  prior_cursor timestamptz, prior_config jsonb NOT NULL CHECK(jsonb_typeof(prior_config)='object'),
  upper_cursor timestamptz NOT NULL CHECK(isfinite(upper_cursor) AND upper_cursor=date_trunc('second',upper_cursor)),
  opened_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  page_complete boolean NOT NULL DEFAULT false,
  state text COLLATE "C" NOT NULL DEFAULT 'open' CHECK(state IN ('open','failed','finished')),
  CHECK(isfinite(opened_at) AND isfinite(expires_at) AND opened_at<expires_at AND expires_at<=opened_at+interval '5 minutes'),
  CHECK(upper_cursor<=opened_at AND (prior_cursor IS NULL OR (isfinite(prior_cursor) AND prior_cursor<upper_cursor)))
);
CREATE UNIQUE INDEX jumia_order_one_open_lease ON jumia_order_private.lease(integration_id) WHERE state='open';
-- Set only by an eventual trusted exact canonical+items import. Caches cannot
-- create members, attest a complete page, or claim a notification was sent.
CREATE TABLE jumia_order_private.member (
  lease_id uuid NOT NULL REFERENCES jumia_order_private.lease(id) ON DELETE CASCADE,
  order_id text COLLATE "C" NOT NULL CHECK(octet_length(order_id) BETWEEN 1 AND 256 AND order_id=btrim(order_id)),
  baci_order_id uuid NOT NULL, written_digest bytea, cache_id uuid, cache_xmin xid, canonical_xmin xid,
  PRIMARY KEY(lease_id,order_id)
);
-- A cache's legacy columns do not identify its integration/authorization or
-- environment. Never retrospectively adopt a pre-existing unproven row.
CREATE TABLE jumia_order_private.cache_binding (
  cache_id uuid PRIMARY KEY, merchant_id uuid NOT NULL, integration_id uuid NOT NULL,
  authorization_id uuid NOT NULL, environment text COLLATE "C" NOT NULL,
  shop_id text COLLATE "C" NOT NULL, marketplace_key text COLLATE "C" NOT NULL,
  country_code text COLLATE "C" NOT NULL, order_id text COLLATE "C" NOT NULL, baci_order_id uuid NOT NULL
);
ALTER TABLE jumia_order_private.lease ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.member ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_order_private.cache_binding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_order_private FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;

CREATE FUNCTION jumia_order_private.allowed(p_op text,p_lease uuid,p_env text,p_order text) RETURNS boolean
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
    AND (p_op='cache' AND jsonb_typeof(c->'order_id')='string' AND (c->>'order_id') COLLATE "C"=p_order
      OR p_op='finish' AND NOT c ? 'order_id' AND p_order IS NULL)
    AND jsonb_typeof(c->'iat')='number' AND jsonb_typeof(c->'exp')='number'
    AND (c->>'iat') COLLATE "C" ~ '^[1-9][0-9]{0,10}$' AND (c->>'exp') COLLATE "C" ~ '^[1-9][0-9]{0,10}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15) IS TRUE;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

CREATE FUNCTION jumia_order_private.lock_scope(l jumia_order_private.lease) RETURNS timestamptz
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE grant_expiry timestamptz; locked_count integer;
BEGIN
  -- A rolling seven-day initial lookback is not a durable checkpoint when
  -- a later lease retries. Bootstrap needs its own persisted lower bound.
  IF l.state<>'open' OR l.prior_cursor IS NULL OR clock_timestamp() NOT BETWEEN l.opened_at AND l.expires_at THEN RETURN NULL; END IF;
  -- Pin this merchant's FK parent to prevent new/reparented integrations and
  -- share-lock its small existing set so an inactive or differently scoped
  -- sibling cannot become ambiguous between the absence check and commit.
  -- No cross-merchant scan, data projection, or sibling write. Oversize holds.
  PERFORM FROM public.merchants WHERE id=l.merchant_id FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM FROM public.marketplace_integrations WHERE merchant_id=l.merchant_id ORDER BY id LIMIT 33 FOR SHARE NOWAIT;
  GET DIAGNOSTICS locked_count=ROW_COUNT;
  IF locked_count>32 THEN RETURN NULL; END IF;
  PERFORM FROM public.marketplace_integrations i WHERE i.id=l.integration_id AND i.merchant_id=l.merchant_id
    AND i.xmin=l.integration_xmin AND i.platform='jumia' AND i.is_active AND i.connection_method='self_authorization'
    AND i.jumia_authorization_id=l.authorization_id AND i.shop_id=l.shop_id AND i.marketplace_key=l.marketplace_key AND i.country_code=l.country_code
    AND i.last_sync_at IS NOT DISTINCT FROM l.prior_cursor AND i.sync_config=l.prior_config
    AND (NOT i.sync_config ? 'orders' OR i.sync_config->'orders'='true'::jsonb) FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- The orders API cannot attribute a shop's orders to a business client.
  -- Compare across grants; an unknown country can overlap this country.
  IF EXISTS(SELECT FROM public.marketplace_integrations i WHERE i.id<>l.integration_id AND i.merchant_id=l.merchant_id
    AND i.is_active AND i.platform='jumia' AND i.shop_id=l.shop_id
    AND (i.country_code=l.country_code OR i.country_code IS NULL)) THEN RETURN NULL; END IF;
  SELECT a.token_expires_at INTO grant_expiry FROM public.jumia_authorizations a WHERE a.id=l.authorization_id
    AND a.merchant_id=l.merchant_id AND a.xmin=l.grant_xmin AND a.rotation_version=l.revision
    AND isfinite(a.token_expires_at) AND a.token_expires_at>clock_timestamp() FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN least(grant_expiry,l.expires_at);
END $$;

CREATE FUNCTION public.write_jumia_order_scheduler_cache(p_lease_id uuid,p_cache jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  l jumia_order_private.lease%ROWTYPE; item jumia_order_private.member%ROWTYPE;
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

CREATE FUNCTION public.finish_jumia_order_scheduler_cursor(p_lease_id uuid,p_last_sync_at timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE l jumia_order_private.lease%ROWTYPE; deadline timestamptz; env text; expected integer; intact integer;
BEGIN
  env:=current_setting('request.jwt.claims',true)::jsonb->>'environment';
  IF NOT jumia_order_private.allowed('finish',p_lease_id,env,NULL) THEN RETURN false; END IF;
  SELECT * INTO l FROM jumia_order_private.lease WHERE id=p_lease_id AND environment=env AND state='open' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  BEGIN
    deadline:=jumia_order_private.lock_scope(l);
    IF deadline IS NULL OR NOT l.page_complete OR l.upper_cursor IS DISTINCT FROM p_last_sync_at THEN RAISE lock_not_available; END IF;
    -- A legacy writer may have changed the physical cached/canonical order
    -- after our successful cache call. Fence even an edit-away/edit-back and
    -- pin both rows through commit. Refuse oversized manifests, never truncate.
    SELECT count(*) INTO expected FROM (SELECT FROM jumia_order_private.member WHERE lease_id=l.id LIMIT 1001) x;
    IF expected>1000 THEN RAISE lock_not_available; END IF;
    SELECT count(*) INTO intact FROM (
      SELECT FROM jumia_order_private.member m
        JOIN public.jumia_orders j ON j.id=m.cache_id AND j.xmin=m.cache_xmin AND j.baci_order_id=m.baci_order_id
          AND j.merchant_id=l.merchant_id AND j.jumia_order_id=m.order_id AND j.jumia_shop_id=l.shop_id AND j.marketplace_key=l.marketplace_key
        JOIN public.orders o ON o.id=m.baci_order_id AND o.xmin=m.canonical_xmin AND o.merchant_id=l.merchant_id
          AND o.external_id=m.order_id AND o.external_source='jumia' AND o.import_metadata @> jsonb_build_object(
            'platform','jumia','shopId',l.shop_id,'marketplaceKey',l.marketplace_key,'jumiaOrderId',m.order_id)
      WHERE m.lease_id=l.id AND m.written_digest IS NOT NULL ORDER BY m.order_id FOR SHARE OF o,j,m NOWAIT
    ) verified;
    IF intact<>expected THEN RAISE lock_not_available; END IF;
    UPDATE public.marketplace_integrations SET last_sync_at=l.upper_cursor,sync_error=NULL,sync_config=l.prior_config-'jumia_full_failure'
      WHERE id=l.integration_id AND merchant_id=l.merchant_id AND xmin=l.integration_xmin AND last_sync_at IS NOT DISTINCT FROM l.prior_cursor
        AND sync_config=l.prior_config;
    IF NOT FOUND THEN RAISE lock_not_available; END IF;
    UPDATE jumia_order_private.lease SET state='finished' WHERE id=l.id;
    IF clock_timestamp()<l.opened_at OR clock_timestamp()>=deadline OR NOT jumia_order_private.allowed('finish',l.id,l.environment,NULL)
      OR private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) IS NOT TRUE THEN RAISE lock_not_available; END IF;
    RETURN true;
  EXCEPTION WHEN OTHERS THEN
    UPDATE jumia_order_private.lease SET state='failed' WHERE id=l.id;
    RETURN false;
  END;
EXCEPTION WHEN data_exception OR lock_not_available THEN RETURN false;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_order_private FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
REVOKE ALL ON FUNCTION public.write_jumia_order_scheduler_cache(uuid,jsonb),public.finish_jumia_order_scheduler_cursor(uuid,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler;
GRANT EXECUTE ON FUNCTION public.write_jumia_order_scheduler_cache(uuid,jsonb),public.finish_jumia_order_scheduler_cursor(uuid,timestamptz)
  TO jumia_order_scheduler;
COMMIT;
