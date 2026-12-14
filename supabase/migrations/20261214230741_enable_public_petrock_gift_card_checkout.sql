ALTER TABLE public.gift_card_wallet_orders
  ADD COLUMN retail_supplier_usd_cents integer
    CHECK (retail_supplier_usd_cents BETWEEN 1 AND 1000000),
  ADD COLUMN retail_next_worker_at timestamptz;

CREATE INDEX gift_card_retail_worker_queue
  ON public.gift_card_wallet_orders (retail_next_worker_at, id)
  WHERE retail_supplier_usd_cents IS NOT NULL;

-- Existing RPCs for placing, settling, and sending email use this order
-- predicate. Retail orders remain authorized after the checkout kill switch
-- is turned off so customers can still receive vouchers and refunds.
CREATE OR REPLACE FUNCTION private.is_gift_card_petrock_pilot_order(
  p_order_id uuid, p_merchant_id uuid, p_product_id text, p_amount_kobo bigint
)
RETURNS boolean
LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = p_merchant_id AND m.slug = 'ogabassey'
  ) AND (
    EXISTS (
      SELECT 1 FROM public.gift_card_wallet_orders o
      WHERE o.id = p_order_id AND o.merchant_id = p_merchant_id
        AND o.product_id = p_product_id AND o.amount_kobo = p_amount_kobo
        AND o.retail_supplier_usd_cents IS NOT NULL
    )
    OR (
      (
        (p_product_id = '2844' AND p_amount_kobo BETWEEN 1000000 AND 3000000)
        OR (p_product_id = '3633' AND p_amount_kobo BETWEEN 300000 AND 999999)
      )
      AND EXISTS (
        SELECT 1 FROM vault.decrypted_secrets v
        WHERE v.name = 'gift_card_petrock_pilot_order_id'
        HAVING count(*) = 1 AND (
          min(v.decrypted_secret) = p_order_id::text || ':' || p_product_id || ':' || p_amount_kobo::text
          OR (p_product_id = '2844'
              AND min(v.decrypted_secret) = p_order_id::text || ':' || p_amount_kobo::text)
        )
      )
    )
  )
$$;

CREATE OR REPLACE FUNCTION public.confirm_gift_card_wallet_quote(p_payload text, p_signature text)
RETURNS TABLE(order_id uuid, order_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  v_order_id uuid;
  v_order_status text;
  v_supplier_cost integer;
  v_is_retail boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'invalid_gift_card_quote' USING ERRCODE = '22023';
  END IF;

  -- The private function verifies the HMAC and session, locks the wallet, and
  -- returns an existing order on replay. Raising here rolls back all writes.
  SELECT result.order_id, result.order_status INTO STRICT v_order_id, v_order_status
    FROM private.confirm_gift_card_wallet_quote(p_payload, p_signature) AS result;

  v_is_retail := (p_payload::jsonb ->> 'checkoutScope') IS NOT DISTINCT FROM 'retail';
  IF v_is_retail THEN
    v_supplier_cost := (p_payload::jsonb ->> 'supplierUsdCents')::integer;
    IF v_supplier_cost IS NULL OR v_supplier_cost NOT BETWEEN 1 AND 1000000 THEN
      RAISE EXCEPTION 'invalid_gift_card_quote' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.gift_card_wallet_orders o
      WHERE o.id = v_order_id AND o.retail_supplier_usd_cents = v_supplier_cost
    ) THEN
      IF NOT EXISTS (
        SELECT 1 FROM vault.decrypted_secrets v
        WHERE v.name = 'gift_card_public_checkout_enabled'
        HAVING count(*) = 1 AND min(v.decrypted_secret) = 'true'
      ) THEN
        RAISE EXCEPTION 'invalid_gift_card_quote' USING ERRCODE = '22023';
      END IF;
      UPDATE public.gift_card_wallet_orders
      SET retail_supplier_usd_cents = v_supplier_cost,
          retail_next_worker_at = clock_timestamp()
      WHERE id = v_order_id AND status = 'paid' AND attempt_started_at IS NULL
        AND product_id IN ('3007', '3006', '2376', '2379', '2067', '2068', '2844', '3633')
        AND retail_supplier_usd_cents IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'invalid_gift_card_quote' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.gift_card_wallet_orders o
    WHERE o.id = v_order_id
      AND o.retail_supplier_usd_cents IS NULL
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

-- Store the supplier price on the order rather than re-pricing existing
-- customer orders against whichever storefront catalog is deployed later.
CREATE FUNCTION public.read_gift_card_retail_order_cost(p_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
  SELECT o.retail_supplier_usd_cents
  FROM public.gift_card_wallet_orders o
  WHERE o.id = p_id AND o.retail_supplier_usd_cents IS NOT NULL
$$;

-- Reserve a small batch using row locks so concurrent cron invocations do
-- not duplicate polling or email work. The separate attempt claim still
-- fences placement when a worker dies after sending the provider request.
CREATE FUNCTION public.reserve_gift_card_retail_work()
RETURNS TABLE(id uuid, needs_submission boolean)
LANGUAGE sql SECURITY DEFINER SET search_path TO ''
AS $$
  WITH due AS (
    SELECT o.id
    FROM public.gift_card_wallet_orders o
    WHERE o.retail_supplier_usd_cents IS NOT NULL
      AND o.retail_next_worker_at <= statement_timestamp()
      AND (
        o.status IN ('paid', 'submitting', 'submitted', 'submission_unknown')
        OR (o.status = 'fulfilled' AND coalesce(o.voucher_email_state, 'pending') = 'pending')
        OR (o.status = 'refunded' AND o.refund_email_state = 'pending')
      )
    ORDER BY o.retail_next_worker_at, o.id
    LIMIT 8
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.gift_card_wallet_orders o
  SET retail_next_worker_at = statement_timestamp() + interval '5 minutes'
  FROM due
  WHERE o.id = due.id
  RETURNING o.id, o.status = 'paid'
$$;

REVOKE ALL ON FUNCTION public.read_gift_card_retail_order_cost(uuid),
  public.reserve_gift_card_retail_work() FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.read_gift_card_retail_order_cost(uuid),
  public.reserve_gift_card_retail_work() TO gift_card_petrock_worker;

-- An unavailable supplier must not indefinitely hold the wallet funds.
-- Never refund an attempted order here, even after a worker times out.
CREATE FUNCTION public.refund_expired_unattempted_gift_card(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  v_order public.gift_card_wallet_orders%ROWTYPE;
BEGIN
  UPDATE public.gift_card_wallet_orders o
  SET status = 'refunded'
  WHERE o.id = p_id AND o.retail_supplier_usd_cents IS NOT NULL
    AND o.created_at <= statement_timestamp() - interval '30 minutes'
    AND o.status = 'paid' AND o.attempt_started_at IS NULL
    AND o.provider_order_id IS NULL AND o.provider_captured_at IS NULL
  RETURNING o.* INTO v_order;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  PERFORM private.credit_gift_card_wallet_refund(v_order, 'Gift card canceled before submission');
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.refund_expired_unattempted_gift_card(uuid)
  FROM PUBLIC, anon, authenticated, service_role, gift_card_petrock_worker;
GRANT EXECUTE ON FUNCTION public.refund_expired_unattempted_gift_card(uuid) TO gift_card_petrock_worker;
