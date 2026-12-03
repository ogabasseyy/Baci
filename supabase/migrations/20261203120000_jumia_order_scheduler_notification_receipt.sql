-- Dormant order notification storage. This migration provides no lease issuer,
-- notification sender, or public receipt writer. The cursor fails closed
-- until an independently scoped sender can prove delivery.
BEGIN;

-- A logical notification belongs to the canonical order and shop, not to
-- one lease. An uncertain attempt must remain visible after a lease is retired.
CREATE TABLE jumia_order_private.notification_receipt (
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production', 'staging')),
  merchant_id uuid NOT NULL,
  shop_id text COLLATE "C" NOT NULL,
  marketplace_key text COLLATE "C" NOT NULL,
  order_id text COLLATE "C" NOT NULL,
  baci_order_id uuid NOT NULL,
  attempt_id uuid NOT NULL UNIQUE,
  attempted_at timestamptz NOT NULL CHECK (isfinite(attempted_at)),
  delivered_at timestamptz CHECK (isfinite(delivered_at) AND delivered_at >= attempted_at),
  PRIMARY KEY (environment, merchant_id, shop_id, marketplace_key, order_id, baci_order_id)
);
ALTER TABLE jumia_order_private.notification_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_order_private.notification_receipt FROM PUBLIC, anon, authenticated,
  service_role, authenticator, jumia_order_scheduler;

CREATE OR REPLACE FUNCTION public.finish_jumia_order_scheduler_cursor(p_lease_id uuid,p_last_sync_at timestamptz) RETURNS boolean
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
        JOIN jumia_order_private.notification_receipt n ON n.environment=l.environment AND n.merchant_id=l.merchant_id
          AND n.shop_id=l.shop_id AND n.marketplace_key=l.marketplace_key AND n.order_id=m.order_id
          AND n.baci_order_id=m.baci_order_id AND n.delivered_at<=clock_timestamp()
      WHERE m.lease_id=l.id AND m.written_digest IS NOT NULL ORDER BY m.order_id FOR SHARE OF o,j,m,n NOWAIT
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

COMMIT;
