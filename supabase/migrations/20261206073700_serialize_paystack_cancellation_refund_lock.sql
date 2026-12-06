-- Acquire the shared per-order payment advisory lock before locking the order
-- and refund rows in record_verified_paystack_cancellation_refund_v1 so stale
-- amendment confirmations cannot deadlock refund reconciliation on cancelled orders.
CREATE OR REPLACE FUNCTION public.record_verified_paystack_cancellation_refund_v1(
  p_refund_id uuid,
  p_provider_status text,
  p_provider_transaction_id numeric,
  p_amount_kobo bigint,
  p_currency text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_refund public.transactions%ROWTYPE;
  v_payment public.transactions%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_order_id uuid;
  v_external_payments integer;
  v_status text := lower(btrim(coalesce(p_provider_status, '')));
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  IF v_status NOT IN ('pending', 'processing', 'needs-attention', 'failed', 'processed')
    OR p_provider_transaction_id IS NULL OR p_amount_kobo IS NULL
    OR p_amount_kobo <= 0 THEN
    RAISE EXCEPTION 'invalid_refund_evidence';
  END IF;

  -- Order id first, unlocked, then take the per-order payment advisory lock
  -- before any order or transaction row lock to serialize with confirmation.
  SELECT order_id INTO v_order_id FROM public.transactions
    WHERE id = p_refund_id AND transaction_type = 'refund';
  IF NOT FOUND THEN RAISE EXCEPTION 'refund_not_found'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_order_id::text, 0)
  );
  SELECT * INTO v_order FROM public.orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND
    OR v_order.cancelled_at IS NULL OR v_order.shipping_status NOT IN ('cancelled', 'canceled') THEN
    RAISE EXCEPTION 'refund_order_mismatch';
  END IF;

  SELECT * INTO v_refund FROM public.transactions
    WHERE id = p_refund_id AND transaction_type = 'refund'
      AND (public.normalized_gateway_name_v1(gateway) = 'PAYSTACK'
        AND gateway_reference ~ '^[0-9]+$'
        OR (public.normalized_gateway_name_v1(gateway) = 'MANUAL'
          AND metadata->>'provider_refund_id' ~ '^[0-9]+$')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'refund_not_found'; END IF;
  IF v_order.merchant_id <> v_refund.merchant_id THEN
    RAISE EXCEPTION 'refund_order_mismatch';
  END IF;
  SELECT * INTO v_payment FROM public.transactions
    WHERE id = CASE WHEN coalesce(v_refund.metadata->>'payment_transaction_id','')
      ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (v_refund.metadata->>'payment_transaction_id')::uuid END
      AND order_id = v_order.id AND merchant_id = v_order.merchant_id
      AND transaction_type = 'payment'
      AND public.normalized_gateway_name_v1(gateway) = 'PAYSTACK'
      AND status = 'completed';
  IF NOT FOUND AND v_refund.metadata->>'payment_transaction_id' IS NULL THEN
    SELECT count(*) INTO v_external_payments FROM public.transactions
      WHERE order_id = v_order.id AND merchant_id = v_order.merchant_id
        AND transaction_type = 'payment' AND status = 'completed'
        AND amount > 0
        AND coalesce(public.normalized_gateway_name_v1(gateway), '') NOT IN
          ('WALLET', 'SAVINGS', 'STORE_CREDIT', 'CASH', 'MANUAL', 'PAY_ON_DELIVERY');
    IF v_external_payments = 1 THEN
      SELECT * INTO v_payment FROM public.transactions
        WHERE order_id = v_order.id AND merchant_id = v_order.merchant_id
          AND transaction_type = 'payment' AND status = 'completed'
          AND amount > 0
          AND public.normalized_gateway_name_v1(gateway) = public.normalized_gateway_name_v1(v_refund.gateway)
          AND amount >= v_refund.amount;
    END IF;
  END IF;
  IF NOT FOUND OR v_payment.gateway_reference IS NULL
    OR v_refund.amount > v_payment.amount
    OR upper(btrim(v_refund.currency)) <> upper(btrim(p_currency))
    OR private.paystack_cancellation_refund_provider_minor(v_refund,v_payment) IS DISTINCT FROM p_amount_kobo
    OR (v_refund.metadata ? 'provider_payment_transaction_id' AND
        CASE WHEN coalesce(v_refund.metadata->>'provider_payment_transaction_id', '') ~ '^[0-9]+$'
                    AND length(v_refund.metadata->>'provider_payment_transaction_id') <= 20
          THEN (v_refund.metadata->>'provider_payment_transaction_id')::numeric
                 IS DISTINCT FROM p_provider_transaction_id
          ELSE true END) THEN
    RAISE EXCEPTION 'refund_evidence_mismatch';
  END IF;

  IF v_refund.status = 'failed' AND v_status <> 'processed' THEN
    INSERT INTO public.paystack_cancellation_refund_notifications
      (order_id, merchant_id, event_type)
    VALUES (v_order.id, v_order.merchant_id, 'failed_merchant_push')
    ON CONFLICT (order_id, event_type) DO NOTHING;
    UPDATE public.transactions SET
      metadata = coalesce(metadata, '{}'::jsonb)
        || jsonb_build_object('provider_refund_status', v_status),
      updated_at = now()
    WHERE id = v_refund.id;
    RETURN 'already_failed';
  END IF;
  IF v_status IN ('failed', 'needs-attention')
    AND v_refund.metadata->>'provider_refund_status' = v_status
    AND (
      (v_status = 'failed' AND v_refund.status = 'completed')
      OR (v_status = 'needs-attention'
          AND v_refund.status IN ('refund_pending', 'completed'))
    )
    AND EXISTS (
      SELECT 1 FROM public.paystack_cancellation_refund_notifications n
      WHERE n.order_id = v_order.id
        AND n.merchant_id = v_order.merchant_id
        AND n.event_type = 'failed_merchant_push'
    ) THEN
    UPDATE public.transactions SET updated_at = now() WHERE id = v_refund.id;
    RETURN v_status;
  END IF;
  UPDATE public.transactions SET
    status = CASE WHEN v_status = 'processed' THEN 'completed'
                  WHEN v_status = 'failed' THEN 'failed'
                  WHEN v_refund.status = 'completed' THEN 'completed'
                  ELSE 'refund_pending' END,
    metadata = (coalesce(metadata, '{}'::jsonb) - 'refund_reconciliation_hold') ||
      jsonb_build_object('provider_refund_status', v_status),
    updated_at = now()
  WHERE id = v_refund.id;

  IF v_status IN ('failed', 'needs-attention') THEN
    UPDATE public.paystack_cancellation_refund_notifications
    SET generation = generation + 1
    WHERE order_id = v_order.id
      AND merchant_id = v_order.merchant_id
      AND event_type = 'failed_merchant_push'
      AND status IN ('pending', 'processing');
    INSERT INTO public.paystack_cancellation_refund_notifications
      (order_id, merchant_id, event_type)
    VALUES (v_order.id, v_order.merchant_id, 'failed_merchant_push')
    ON CONFLICT (order_id, event_type) DO UPDATE SET
      status = 'pending',
      attempts = 0,
      claimed_at = NULL,
      claim_token = NULL,
      last_error = NULL,
      sent_at = NULL,
      created_at = now(),
      generation = 0
    WHERE paystack_cancellation_refund_notifications.status IN
      ('sent', 'failed', 'delivery_uncertain');
    RETURN v_status;
  END IF;
  IF v_status <> 'processed' THEN RETURN v_status; END IF;

  IF private.reconciliation_should_finalize_v1(
    v_order.id, v_order.merchant_id, v_order.currency, v_order.payment_status
  ) THEN
    PERFORM public.finalize_refunded_cancellation_order_v1(
      v_order.id, v_order.merchant_id, v_refund.id
    );
    UPDATE public.order_cancellation_side_effects
       SET status = 'completed',
           completed_at = COALESCE(completed_at, now()),
           error = NULL
     WHERE order_id = v_order.id AND step = 'refund'
       AND status = 'delivery_uncertain'
       AND NOT EXISTS (
         SELECT 1 FROM public.reconciliation_review rr
          WHERE rr.order_id = v_order.id
            AND (rr.merchant_id = v_order.merchant_id OR rr.merchant_id IS NULL)
            AND rr.resolved_at IS NULL);
  END IF;
  RETURN 'processed';
END;
$$;
REVOKE ALL ON FUNCTION public.record_verified_paystack_cancellation_refund_v1(uuid,text,numeric,bigint,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_verified_paystack_cancellation_refund_v1(uuid,text,numeric,bigint,text)
  TO service_role;
