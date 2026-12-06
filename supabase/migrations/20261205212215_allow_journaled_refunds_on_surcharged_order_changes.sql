CREATE OR REPLACE FUNCTION private.enforce_paystack_checkout_surcharge_refund()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_payment public.transactions%ROWTYPE;
  v_ids uuid[];
BEGIN
  IF NEW.transaction_type <> 'refund' THEN RETURN NEW; END IF;
  -- The amendment journal proves this separate merchant refund. The provider
  -- surcharge rules still govern refunds against the original capture.
  IF TG_OP = 'INSERT' AND private.matches_paid_order_merchant_delta(NEW) THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND ROW(NEW.order_id,NEW.merchant_id,NEW.gateway,NEW.amount,NEW.currency,NEW.gateway_reference,
      NEW.metadata->'provider_refund_amount_minor',NEW.metadata->'payment_transaction_id')
    IS NOT DISTINCT FROM ROW(OLD.order_id,OLD.merchant_id,OLD.gateway,OLD.amount,OLD.currency,OLD.gateway_reference,
      OLD.metadata->'provider_refund_amount_minor',OLD.metadata->'payment_transaction_id')
    AND NOT (OLD.status = 'failed' AND NEW.status IS DISTINCT FROM OLD.status) THEN
    RETURN NEW;
  END IF;

  SELECT array_agg(t.id) INTO v_ids FROM public.transactions t
  WHERE t.order_id = NEW.order_id AND t.merchant_id = NEW.merchant_id
    AND t.transaction_type = 'payment' AND t.status = 'completed'
    AND t.gateway_response ? 'baci_paystack_checkout_customer_fee_minor';
  IF v_ids IS NULL AND NOT COALESCE(NEW.metadata ? 'provider_refund_amount_minor',false) THEN
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.orders o WHERE o.id = NEW.order_id AND o.merchant_id = NEW.merchant_id FOR UPDATE;
  SELECT t.* INTO v_payment FROM public.transactions t
  WHERE t.id::text = NEW.metadata->>'payment_transaction_id'
    AND t.order_id = NEW.order_id AND t.merchant_id = NEW.merchant_id
    AND t.transaction_type = 'payment' AND t.status = 'completed';
  IF NOT FOUND OR private.paystack_cancellation_refund_provider_minor(NEW,v_payment) IS NULL THEN
    RAISE EXCEPTION 'refund_evidence_mismatch';
  END IF;
  IF v_payment.id = ANY(v_ids) AND NEW.status <> 'failed' AND EXISTS (
    SELECT 1 FROM public.transactions r
    WHERE r.order_id = NEW.order_id AND r.merchant_id = NEW.merchant_id
      AND r.transaction_type = 'refund' AND r.id IS DISTINCT FROM NEW.id
      AND r.gateway_reference IS DISTINCT FROM NEW.gateway_reference
      AND (r.metadata->>'payment_transaction_id' IS NULL
        OR r.metadata->>'payment_transaction_id' = v_payment.id::text)
      AND (r.status IS DISTINCT FROM 'failed'
        OR r.metadata->>'provider_refund_status' IS DISTINCT FROM 'failed')
  ) THEN
    RAISE EXCEPTION 'refund_evidence_mismatch';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_paystack_checkout_surcharge_refund() FROM PUBLIC, anon, authenticated, service_role;
