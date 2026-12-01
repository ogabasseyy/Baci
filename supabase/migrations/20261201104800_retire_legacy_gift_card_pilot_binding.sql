-- Keep recovery available if a legacy purchase appeared before cutover.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.gift_card_wallet_orders o
      JOIN vault.decrypted_secrets v ON v.decrypted_secret = o.id::text
     WHERE v.name = 'gift_card_petrock_pilot_order_id'
       AND o.status NOT IN ('fulfilled', 'refunded')
  ) THEN
    RAISE EXCEPTION 'Reconcile the legacy gift card order before retiring its binding';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private.is_gift_card_petrock_pilot_order(
  p_order_id uuid, p_merchant_id uuid, p_product_id text, p_amount_kobo bigint
)
RETURNS boolean
LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT p_product_id = '2844' AND p_amount_kobo BETWEEN 1000000 AND 3000000
    AND EXISTS (
      SELECT 1 FROM public.merchants m
      WHERE m.id = p_merchant_id AND m.slug = 'ogabassey'
    )
    AND EXISTS (
      SELECT 1
      FROM vault.decrypted_secrets v
      WHERE v.name = 'gift_card_petrock_pilot_order_id'
      HAVING count(*) = 1
         AND min(v.decrypted_secret) = p_order_id::text || ':' || p_amount_kobo::text
    )
$$;
