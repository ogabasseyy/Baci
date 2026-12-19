BEGIN;
-- Opt-in by the database owner only. No schedule or enrollment here.
CREATE TABLE public.jumia_legacy_edge_owners (
  integration_id uuid PRIMARY KEY REFERENCES public.marketplace_integrations(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL,
  shop_id text NOT NULL CHECK (btrim(shop_id) <> ''),
  UNIQUE (merchant_id, shop_id)
);
ALTER TABLE public.jumia_legacy_edge_owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jumia_legacy_edge_owners FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.jumia_legacy_edge_owners TO service_role;

-- The existing background workers can only debit the shared bucket for
-- an active, opted-in destination. Never grant access to private slots.
CREATE FUNCTION public.reserve_jumia_legacy_order_slot(
  p_integration_id uuid, p_merchant_id uuid, p_shop_id text, p_worker text
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = '' SET lock_timeout = '200ms' AS $$
DECLARE issued numeric;
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.marketplace_integrations i
    WHERE i.id=p_integration_id AND i.merchant_id=p_merchant_id
      AND coalesce(nullif(i.shop_id,''),'oauth')=p_shop_id
      AND i.platform='jumia' AND i.is_active AND i.sync_config->'orders'='true'::jsonb
      AND (
        (p_worker='edge' AND i.connection_method='oauth' AND i.jumia_authorization_id IS NULL
          AND EXISTS (SELECT FROM public.jumia_legacy_edge_owners o
            WHERE o.integration_id=i.id AND o.merchant_id=i.merchant_id AND o.shop_id=i.shop_id))
        OR (p_worker='vps' AND NOT EXISTS (SELECT FROM public.jumia_legacy_edge_owners o
          WHERE o.integration_id=i.id OR (o.merchant_id=i.merchant_id AND o.shop_id=i.shop_id
            AND i.connection_method='oauth')))
      )
  ) THEN RETURN false; END IF;
  issued := floor(extract(epoch FROM clock_timestamp()));
  RETURN jumia_quota_private.take_slot(gen_random_uuid(),issued,issued+2);
END $$;
REVOKE ALL ON FUNCTION public.reserve_jumia_legacy_order_slot(uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_jumia_legacy_order_slot(uuid,uuid,text,text) TO service_role;
COMMIT;
