-- Legacy Edge is cache-only: R3's canonical order/lease proof cannot be
-- manufactured here. No token, registration, provider body or customer data.
CREATE TABLE public.jumia_edge_expo_delivery (
  merchant_id uuid NOT NULL,
  integration_id uuid NOT NULL,
  shop_id text NOT NULL,
  jumia_order_id text NOT NULL,
  state text NOT NULL DEFAULT 'ready',
  attempt_id uuid,
  tickets text[],
  PRIMARY KEY (merchant_id, jumia_order_id),
  CHECK (
    (state = 'ready' AND attempt_id IS NULL AND tickets IS NULL)
    OR (state = 'sending' AND attempt_id IS NOT NULL AND tickets IS NULL)
    OR (state = 'accepted' AND attempt_id IS NOT NULL AND tickets IS NOT NULL
        AND cardinality(tickets) BETWEEN 1 AND 100 AND array_position(tickets, NULL) IS NULL)
    OR (state = 'done' AND tickets IS NULL)
  )
);
CREATE INDEX jumia_edge_expo_pending ON public.jumia_edge_expo_delivery (integration_id)
  WHERE state <> 'done';
ALTER TABLE public.jumia_edge_expo_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jumia_edge_expo_delivery FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.jumia_edge_expo_delivery TO service_role;

-- Fence sends at the compare-and-swap, not just at initial discovery.
CREATE FUNCTION public.guard_jumia_edge_expo_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'ready' THEN RAISE EXCEPTION 'invalid initial notification'; END IF;
  ELSIF (NEW.merchant_id,NEW.jumia_order_id,NEW.shop_id,NEW.integration_id)
     IS DISTINCT FROM (OLD.merchant_id,OLD.jumia_order_id,OLD.shop_id,OLD.integration_id)
    OR NOT (
      (OLD.state = 'ready' AND NEW.state IN ('sending','done'))
      OR (OLD.state = 'sending' AND NEW.state = 'accepted' AND OLD.attempt_id = NEW.attempt_id)
      OR (OLD.state = 'accepted' AND NEW.state = 'done' AND OLD.attempt_id IS NOT DISTINCT FROM NEW.attempt_id)
      OR (OLD.state IN ('sending','accepted') AND NEW.state = 'ready')
    ) THEN
    RAISE EXCEPTION 'invalid notification transition';
  END IF;
  IF NEW.state = 'sending' AND NOT EXISTS (
    SELECT 1 FROM public.jumia_legacy_edge_owners o
    JOIN public.marketplace_integrations i ON i.id=o.integration_id
      AND i.merchant_id=o.merchant_id AND i.shop_id=o.shop_id
    JOIN public.jumia_orders j ON j.merchant_id=i.merchant_id AND j.jumia_shop_id=i.shop_id
    WHERE o.integration_id=NEW.integration_id AND o.merchant_id=NEW.merchant_id AND o.shop_id=NEW.shop_id
      AND i.platform='jumia' AND i.is_active AND i.connection_method='oauth'
      AND i.sync_config->'orders'='true'::jsonb
      AND j.jumia_order_id=NEW.jumia_order_id AND NOT j.notification_sent
  ) THEN
    RAISE EXCEPTION 'order notification scope unavailable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_jumia_edge_expo_delivery() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_jumia_edge_expo_delivery BEFORE INSERT OR UPDATE ON public.jumia_edge_expo_delivery
  FOR EACH ROW EXECUTE FUNCTION public.guard_jumia_edge_expo_delivery();
