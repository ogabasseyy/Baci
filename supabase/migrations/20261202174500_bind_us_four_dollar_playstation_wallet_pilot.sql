-- Keep the prior $10 binding format working. The $4 pilot requires an
-- explicit product identifier in the singleton Vault binding.
CREATE OR REPLACE FUNCTION private.is_gift_card_petrock_pilot_order(
  p_order_id uuid, p_merchant_id uuid, p_product_id text, p_amount_kobo bigint
)
RETURNS boolean
LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT (
      (p_product_id = '2844' AND p_amount_kobo BETWEEN 1000000 AND 3000000)
      OR (p_product_id = '3633' AND p_amount_kobo BETWEEN 300000 AND 999999)
    )
    AND EXISTS (
      SELECT 1 FROM public.merchants m
      WHERE m.id = p_merchant_id AND m.slug = 'ogabassey'
    )
    AND EXISTS (
      SELECT 1
      FROM vault.decrypted_secrets v
      WHERE v.name = 'gift_card_petrock_pilot_order_id'
      HAVING count(*) = 1 AND (
        min(v.decrypted_secret) = p_order_id::text || ':' || p_product_id || ':' || p_amount_kobo::text
        OR (p_product_id = '2844'
            AND min(v.decrypted_secret) = p_order_id::text || ':' || p_amount_kobo::text)
      )
    )
$$;

CREATE OR REPLACE FUNCTION public.confirm_gift_card_wallet_quote(p_payload text, p_signature text)
RETURNS TABLE(order_id uuid, order_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_order_id uuid;
  v_order_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'invalid_gift_card_quote' USING ERRCODE = '22023';
  END IF;

  SELECT confirmation.order_id, confirmation.order_status INTO STRICT v_order_id, v_order_status
    FROM private.confirm_gift_card_wallet_quote(p_payload, p_signature) AS confirmation;

  IF NOT EXISTS (
    SELECT 1 FROM public.gift_card_wallet_orders o
    WHERE o.id = v_order_id
      AND (
        o.product_id NOT IN ('2844', '3633')
        OR private.is_gift_card_petrock_pilot_order(o.id, o.merchant_id, o.product_id, o.amount_kobo)
      )
  ) THEN
    RAISE EXCEPTION 'invalid_gift_card_quote' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY SELECT v_order_id, v_order_status;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'invalid_gift_card_quote' USING ERRCODE = '22023';
END;
$$;
