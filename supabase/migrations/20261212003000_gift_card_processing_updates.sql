ALTER TABLE public.gift_card_wallet_orders
  ADD COLUMN last_processing_email_claim_at timestamptz;

DROP FUNCTION public.read_customer_gift_card_order(uuid);
CREATE FUNCTION public.read_customer_gift_card_order(p_id uuid)
RETURNS TABLE(product_id text, amount_kobo bigint, status text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT o.product_id, o.amount_kobo,
    CASE WHEN o.status IN ('refunded', 'fulfilled') THEN o.status ELSE 'processing' END,
    o.created_at
  FROM public.gift_card_wallet_orders o
  JOIN public.customers c ON c.id = o.customer_id AND c.merchant_id = o.merchant_id
  JOIN public.merchants m ON m.id = o.merchant_id AND m.slug = 'ogabassey'
  WHERE o.id = p_id AND c.user_id = (SELECT auth.uid())
$$;

REVOKE ALL ON FUNCTION public.read_customer_gift_card_order(uuid)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.read_customer_gift_card_order(uuid) TO authenticated;

-- Claim and consume one reminder atomically. An uncertain mail outcome is
-- never replayed. The next reminder is eligible two hours after this claim.
CREATE FUNCTION public.claim_gift_card_processing_email(p_id uuid)
RETURNS TABLE(recipient text, reminder_at timestamptz, needs_attention boolean)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  UPDATE public.gift_card_wallet_orders o
  SET last_processing_email_claim_at = statement_timestamp()
  FROM public.customers c
  JOIN auth.users u ON u.id = c.user_id
  WHERE o.id = p_id AND c.id = o.customer_id AND c.merchant_id = o.merchant_id
    AND u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email), '') IS NOT NULL
    AND o.status IN ('paid', 'submitting', 'submitted', 'submission_unknown')
    AND o.created_at <= statement_timestamp() - interval '1 hour'
    AND (o.last_processing_email_claim_at IS NULL
      OR o.last_processing_email_claim_at <= statement_timestamp() - interval '2 hours')
    AND private.is_gift_card_petrock_pilot_order(o.id, o.merchant_id, o.product_id, o.amount_kobo)
  RETURNING u.email::text, o.last_processing_email_claim_at,
    o.created_at <= statement_timestamp() - interval '5 hours'
$$;

REVOKE ALL ON FUNCTION public.claim_gift_card_processing_email(uuid)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.claim_gift_card_processing_email(uuid) TO gift_card_petrock_worker;
