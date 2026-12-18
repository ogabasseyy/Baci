-- Require the Vault binding for the PlayStation pilot SKU. Other signed
-- quotes retain the existing wallet authorization and ledger semantics.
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
        o.product_id <> '2844'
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
