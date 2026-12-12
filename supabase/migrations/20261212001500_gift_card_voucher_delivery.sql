ALTER TABLE public.gift_card_wallet_orders
  ADD COLUMN voucher_email_state text
  CHECK (voucher_email_state IN ('pending', 'dispatching', 'sent', 'needs_review'));

-- The buyer can read only their own fulfilled order's encrypted receipt.
CREATE FUNCTION public.read_customer_gift_card_voucher(p_id uuid)
RETURNS TABLE (sealed_replay text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT o.sealed_provider_replay
  FROM public.gift_card_wallet_orders o
  JOIN public.customers c ON c.id = o.customer_id AND c.merchant_id = o.merchant_id
  JOIN public.merchants m ON m.id = o.merchant_id AND m.slug = 'ogabassey'
  WHERE o.id = p_id AND c.user_id = (SELECT auth.uid())
    AND o.status = 'fulfilled' AND o.provider_terminal_status = 'success'
    AND o.sealed_provider_replay IS NOT NULL
$$;

CREATE FUNCTION public.claim_gift_card_voucher_email(p_id uuid)
RETURNS TABLE (recipient text, sealed_replay text)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  UPDATE public.gift_card_wallet_orders o
  SET voucher_email_state = 'dispatching'
  FROM public.customers c
  JOIN auth.users u ON u.id = c.user_id
  WHERE o.id = p_id AND c.id = o.customer_id AND c.merchant_id = o.merchant_id
    AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email), '') IS NOT NULL
    AND o.status = 'fulfilled' AND o.provider_terminal_status = 'success'
    AND o.sealed_provider_replay IS NOT NULL
    AND (o.voucher_email_state IS NULL OR o.voucher_email_state = 'pending')
    AND private.is_gift_card_petrock_pilot_order(o.id, o.merchant_id, o.product_id, o.amount_kobo)
  RETURNING u.email::text, o.sealed_provider_replay
$$;

CREATE FUNCTION public.finish_gift_card_voucher_email(p_id uuid, p_state text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  UPDATE public.gift_card_wallet_orders o
  SET voucher_email_state = p_state
  WHERE o.id = p_id AND o.status = 'fulfilled' AND o.voucher_email_state = 'dispatching'
    AND p_state IN ('pending', 'sent', 'needs_review')
    AND private.is_gift_card_petrock_pilot_order(o.id, o.merchant_id, o.product_id, o.amount_kobo)
$$;

REVOKE ALL ON FUNCTION public.read_customer_gift_card_voucher(uuid)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.read_customer_gift_card_voucher(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.claim_gift_card_voucher_email(uuid),
  public.finish_gift_card_voucher_email(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.claim_gift_card_voucher_email(uuid),
  public.finish_gift_card_voucher_email(uuid, text)
  TO gift_card_petrock_worker;
