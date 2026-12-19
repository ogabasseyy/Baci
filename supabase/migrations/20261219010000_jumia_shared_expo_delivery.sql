BEGIN;
-- Reuse the existing service-only ledger, PK, RLS and ACLs. Existing
-- ready/sending/accepted rows retain their Edge interpretation. A sender
-- label is a routing check, not an independent database principal.
ALTER TABLE public.jumia_edge_expo_delivery
  ADD COLUMN legacy_hold boolean NOT NULL DEFAULT true,
  ADD COLUMN sender text NOT NULL DEFAULT 'edge' CHECK (sender IN ('edge','vps')),
  ADD COLUMN vps_delivered boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT jumia_delivery_sender_state CHECK (
    (sender='edge' AND NOT vps_delivered) OR
    (sender='vps' AND attempt_id IS NOT NULL AND
      (state='done' OR (state='sending' AND NOT vps_delivered)))
  );

-- No evidence of an earlier send is not evidence of a safe retry. Preserve
-- receipt reconciliation for inherited tickets but never auto-send old rows.
ALTER TABLE public.jumia_edge_expo_delivery ALTER COLUMN legacy_hold SET DEFAULT false;

CREATE OR REPLACE FUNCTION public.guard_jumia_edge_expo_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'ready' THEN RAISE EXCEPTION 'invalid initial notification'; END IF;
    -- Historical aggregate attempts lack the uncertainty bit. Do not create
    -- fresh dispatch authority over any such evidence, including failures.
    IF NOT EXISTS (SELECT FROM public.jumia_edge_expo_delivery d
        WHERE d.merchant_id=NEW.merchant_id AND d.jumia_order_id=NEW.jumia_order_id)
      AND EXISTS (SELECT FROM public.push_notification_attempts p
        WHERE p.merchant_id=NEW.merchant_id AND p.notification_type='new_order'
          AND p.payload->>'jumia_order_id'=NEW.jumia_order_id) THEN
      RAISE EXCEPTION 'order notification history requires reconciliation';
    END IF;
  ELSIF OLD.legacy_hold IS DISTINCT FROM NEW.legacy_hold
      OR (OLD.legacy_hold AND OLD.state='ready' AND NOT (
        NEW.state='done' AND EXISTS (
          SELECT FROM public.jumia_orders j
          WHERE j.merchant_id=OLD.merchant_id AND j.jumia_shop_id=OLD.shop_id
            AND j.jumia_order_id=OLD.jumia_order_id AND j.notification_sent
        )
      )) THEN
    RAISE EXCEPTION 'order notification history requires reconciliation';
  ELSIF (NEW.merchant_id,NEW.jumia_order_id,NEW.shop_id,NEW.integration_id)
     IS DISTINCT FROM (OLD.merchant_id,OLD.jumia_order_id,OLD.shop_id,OLD.integration_id)
    OR NOT (
      (OLD.state='ready' AND NEW.state='sending')
      OR (OLD.state='ready' AND NEW.state='done' AND NEW.sender='edge' AND NEW.attempt_id IS NULL)
      OR (OLD.state='sending' AND OLD.sender=NEW.sender AND OLD.attempt_id=NEW.attempt_id
          AND ((NEW.sender='edge' AND NEW.state='accepted') OR (NEW.sender='vps' AND NEW.state='done')))
      OR (OLD.state='accepted' AND NEW.state='done' AND NEW.sender='edge'
          AND OLD.attempt_id IS NOT DISTINCT FROM NEW.attempt_id)
      OR (OLD.state IN ('sending','accepted') AND NEW.state='ready')
    ) IS TRUE THEN
    RAISE EXCEPTION 'invalid notification transition';
  END IF;
  IF NEW.state='sending' AND NOT EXISTS (
    SELECT FROM public.marketplace_integrations i
    JOIN public.jumia_orders j ON j.merchant_id=i.merchant_id AND j.jumia_shop_id=NEW.shop_id
    WHERE i.id=NEW.integration_id AND i.merchant_id=NEW.merchant_id
      AND coalesce(nullif(i.shop_id,''),'oauth')=NEW.shop_id
      AND i.platform='jumia' AND i.is_active AND i.sync_config->'orders'='true'::jsonb
      AND j.jumia_order_id=NEW.jumia_order_id AND NOT j.notification_sent
      AND (
        (NEW.sender='edge' AND i.connection_method='oauth' AND i.jumia_authorization_id IS NULL
          AND EXISTS (SELECT FROM public.jumia_legacy_edge_owners o
            WHERE o.integration_id=i.id AND o.merchant_id=i.merchant_id AND o.shop_id=i.shop_id))
        OR (NEW.sender='vps' AND NOT EXISTS (SELECT FROM public.jumia_legacy_edge_owners o
          WHERE o.integration_id=i.id OR (o.merchant_id=i.merchant_id AND o.shop_id=NEW.shop_id)))
      )
  ) THEN
    RAISE EXCEPTION 'order notification scope unavailable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_jumia_edge_expo_delivery() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
