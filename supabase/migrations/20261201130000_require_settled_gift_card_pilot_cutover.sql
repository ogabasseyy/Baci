-- The production applier runs this with the other pilot migrations. A
-- rotated Vault binding must not hide a previously charged, unsettled order.
DO $$
BEGIN
  LOCK TABLE public.gift_card_wallet_orders IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1
    FROM public.gift_card_wallet_orders o
    JOIN public.merchants m ON m.id = o.merchant_id
    WHERE m.slug = 'ogabassey'
      AND o.product_id = '2844'
      AND o.status NOT IN ('fulfilled', 'refunded')
  ) THEN
    RAISE EXCEPTION 'Reconcile unsettled PlayStation pilot orders before cutover';
  END IF;
END;
$$;
