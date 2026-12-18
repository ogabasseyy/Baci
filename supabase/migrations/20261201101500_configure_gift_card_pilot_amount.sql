-- Pin the approved charge to the same Vault record as the single order ID.
-- Keep the legacy UUID-only entry working during the deployment cutover.
CREATE OR REPLACE FUNCTION private.is_gift_card_petrock_pilot_order(
  p_order_id uuid, p_merchant_id uuid, p_product_id text, p_amount_kobo bigint
)
RETURNS boolean
LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT p_product_id = '2844' AND p_amount_kobo BETWEEN 1 AND 999999999
    AND EXISTS (
      SELECT 1 FROM public.merchants m
      WHERE m.id = p_merchant_id AND m.slug = 'ogabassey'
    )
    AND EXISTS (
      SELECT 1
      FROM vault.decrypted_secrets v
      WHERE v.name = 'gift_card_petrock_pilot_order_id'
      HAVING count(*) = 1 AND (
        min(v.decrypted_secret) = p_order_id::text || ':' || p_amount_kobo::text
        OR (p_amount_kobo = 1673573 AND min(v.decrypted_secret) = p_order_id::text)
      )
    )
$$;
