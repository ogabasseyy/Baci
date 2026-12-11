ALTER TABLE public.gift_card_wallet_orders
  ADD COLUMN IF NOT EXISTS refund_email_state text
  CHECK (refund_email_state IN ('pending', 'dispatching', 'sent', 'needs_review'));

CREATE FUNCTION private.queue_gift_card_refund_email()
RETURNS trigger
LANGUAGE plpgsql SET search_path TO ''
AS $$
BEGIN
  NEW.refund_email_state := 'pending';
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.queue_gift_card_refund_email()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER queue_gift_card_refund_email
  BEFORE UPDATE OF status ON public.gift_card_wallet_orders
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'refunded')
  EXECUTE FUNCTION private.queue_gift_card_refund_email();

-- Buyers get a fixed projection. Supplier data and email state stay private.
CREATE FUNCTION public.read_customer_gift_card_order(p_id uuid)
RETURNS TABLE(product_id text, amount_kobo bigint, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT o.product_id, o.amount_kobo,
    CASE WHEN o.status IN ('refunded', 'fulfilled') THEN o.status ELSE 'processing' END
  FROM public.gift_card_wallet_orders o
  JOIN public.customers c ON c.id = o.customer_id AND c.merchant_id = o.merchant_id
  JOIN public.merchants m ON m.id = o.merchant_id AND m.slug = 'ogabassey'
  WHERE o.id = p_id AND c.user_id = (SELECT auth.uid())
$$;

REVOKE ALL ON FUNCTION public.read_customer_gift_card_order(uuid)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.read_customer_gift_card_order(uuid)
  TO authenticated;

-- The restricted worker can claim only the Vault-bound pilot and only for
-- the original buyer's currently verified sign-in address.
CREATE FUNCTION public.claim_gift_card_refund_email(p_id uuid)
RETURNS TABLE(recipient text, amount_kobo bigint)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  UPDATE public.gift_card_wallet_orders o
  SET refund_email_state = 'dispatching'
  FROM public.customers c
  JOIN auth.users u ON u.id = c.user_id
  WHERE o.id = p_id AND c.id = o.customer_id AND c.merchant_id = o.merchant_id
    AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email), '') IS NOT NULL
    AND o.status = 'refunded' AND o.refund_email_state = 'pending'
    AND private.is_gift_card_petrock_pilot_order(o.id, o.merchant_id, o.product_id, o.amount_kobo)
  RETURNING u.email::text, o.amount_kobo
$$;

CREATE FUNCTION public.finish_gift_card_refund_email(p_id uuid, p_state text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  UPDATE public.gift_card_wallet_orders o
  SET refund_email_state = p_state
  WHERE o.id = p_id AND o.status = 'refunded' AND o.refund_email_state = 'dispatching'
    AND p_state IN ('pending', 'sent', 'needs_review')
    AND private.is_gift_card_petrock_pilot_order(o.id, o.merchant_id, o.product_id, o.amount_kobo)
$$;

REVOKE ALL ON FUNCTION public.claim_gift_card_refund_email(uuid),
  public.finish_gift_card_refund_email(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.claim_gift_card_refund_email(uuid),
  public.finish_gift_card_refund_email(uuid, text)
  TO gift_card_petrock_worker;
