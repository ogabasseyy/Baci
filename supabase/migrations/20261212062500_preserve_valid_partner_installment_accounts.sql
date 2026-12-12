CREATE OR REPLACE FUNCTION public.supersede_stale_piggyvest_order_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_transaction_paid numeric;
  v_wallet_transaction_paid numeric;
  v_savings_paid numeric;
  v_outstanding_kobo bigint;
  v_active_superseded integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.piggyvest_order_account_requests AS r
    WHERE r.order_id = NEW.id AND r.status IN ('active', 'requested')
  ) THEN
    RETURN NEW;
  END IF;

  SELECT
    COALESCE(sum(COALESCE(t.amount, 0)), 0)::numeric,
    COALESCE(sum(COALESCE(t.amount, 0)) FILTER (
      WHERE lower(COALESCE(t.gateway, '')) IN ('wallet', 'store_credit')
    ), 0)::numeric
  INTO v_transaction_paid, v_wallet_transaction_paid
  FROM public.transactions AS t
  WHERE t.order_id = NEW.id
    AND t.merchant_id = NEW.merchant_id
    AND t.transaction_type = 'payment'
    AND t.status IN ('success', 'completed');

  SELECT COALESCE(sum(COALESCE(r.amount, 0)), 0)::numeric
  INTO v_savings_paid
  FROM public.customer_savings_redemptions AS r
  WHERE r.order_id = NEW.id
    AND r.merchant_id = NEW.merchant_id
    AND r.metadata ->> 'reversed_at' IS NULL;

  v_outstanding_kobo := round(greatest(
    COALESCE(NEW.total, 0) - greatest(
      COALESCE(NEW.amount_paid, 0),
      v_transaction_paid + greatest(
        0,
        COALESCE(NEW.wallet_amount_used, 0) - v_wallet_transaction_paid
      ) + v_savings_paid
    ),
    0
  ) * 100)::bigint;

  WITH superseded AS (
    UPDATE public.piggyvest_order_account_requests AS r
    SET status = 'superseded', updated_at = now()
    WHERE r.order_id = NEW.id
      AND r.status IN ('active', 'requested')
      AND CASE
        -- Legacy reservations must match the entire outstanding balance.
        WHEN r.partner_installment_key IS NULL THEN
          r.expected_amount_kobo IS DISTINCT FROM v_outstanding_kobo
        -- A separate payment need not invalidate a smaller agreed installment.
        -- Respect both the settled ledger and the reservation RPC's net balance.
        ELSE NEW.payment_status NOT IN ('pending', 'unpaid', 'partially_paid')
          OR NEW.cancelled_at IS NOT NULL
          OR NEW.shipping_status IN ('cancelled', 'canceled')
          OR r.merchant_id IS DISTINCT FROM NEW.merchant_id
          OR NOT private.is_accepted_partner_credit_order(NEW.id)
          OR r.expected_amount_kobo > LEAST(
            v_outstanding_kobo,
            round(private.credit_direct_net_payable(
              NEW.id, NEW.merchant_id, NEW.total, NEW.amount_paid,
              NEW.wallet_amount_used, NEW.payment_status
            ) * 100)::bigint
          )
      END
    RETURNING r.status AS previous_status, r.account_number
  )
  SELECT count(*) INTO v_active_superseded FROM superseded;
  IF v_active_superseded = 0 THEN
    RETURN NEW;
  END IF;

  UPDATE public.order_payment_accounts AS opa
  SET expires_at = now()
  WHERE opa.order_id = NEW.id
    AND opa.provider = 'piggyvest'
    AND (opa.expires_at IS NULL OR opa.expires_at > now())
    -- Only when no request still stands behind the account.
    AND NOT EXISTS (
      SELECT 1 FROM public.piggyvest_order_account_requests AS r
      WHERE r.order_id = NEW.id
        AND r.account_number = opa.account_number
        AND r.status IN ('active', 'received', 'paid', 'review')
    );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.supersede_stale_piggyvest_order_account()
  FROM PUBLIC, anon, authenticated;
