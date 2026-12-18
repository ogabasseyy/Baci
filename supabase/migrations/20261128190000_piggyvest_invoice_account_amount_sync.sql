-- PiggyVest one-time accounts: keep the offered account in step with the order.
--
-- An EXACT_ONLY account is reserved for one amount. When staff (or a partial
-- payment) change an unpaid order's outstanding balance after the account was
-- attached, the old account must stop being offered: paying the new balance
-- would be rejected to review. Only the Paystack payable amount is refreshed
-- by the existing order-edit path, so this trigger covers PiggyVest.
--
-- After a change to total, amount_paid or wallet_amount_used, the outstanding
-- balance is recomputed (same computation as request_piggyvest_order_account
-- and claim_piggyvest_order_account_inflow). Any 'active' or 'requested'
-- request whose expected amount differs is marked 'superseded' and, for an
-- active one, the order's piggyvest order_payment_accounts row is expired
-- (expires_at = now()), which every selector (TypeScript and SQL) already
-- treats as ineligible. 'received', 'paid', 'review' and other requests are
-- never touched, and nothing runs for unrelated column edits.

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
      AND r.expected_amount_kobo IS DISTINCT FROM v_outstanding_kobo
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

DROP TRIGGER IF EXISTS piggyvest_order_account_amount_sync_trg
  ON public.orders;
CREATE TRIGGER piggyvest_order_account_amount_sync_trg
  AFTER UPDATE OF total, amount_paid, wallet_amount_used ON public.orders
  FOR EACH ROW
  WHEN (
    OLD.total IS DISTINCT FROM NEW.total
    OR OLD.amount_paid IS DISTINCT FROM NEW.amount_paid
    OR OLD.wallet_amount_used IS DISTINCT FROM NEW.wallet_amount_used
  )
  EXECUTE FUNCTION public.supersede_stale_piggyvest_order_account();
