-- Validate and certify Paystack customer-paid checkout surcharges on unbound
-- regular orders in transactions.gateway_response so direct-split and
-- integration settlements and full-charge refunds see the verified surcharge.

CREATE FUNCTION private.paystack_unbound_checkout_customer_fee(
  p_receipt jsonb,
  p_expected_minor bigint,
  p_reference text
) RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_charged bigint;
  v_requested bigint;
  v_fee bigint;
  v_subaccount jsonb;
  v_subaccount_code text;
  v_fees_split jsonb;
  v_sub_share bigint;
  v_int_share bigint;
  v_pay_share bigint;
BEGIN
  IF p_expected_minor IS NULL OR p_expected_minor <= 0
    OR p_receipt IS NULL OR jsonb_typeof(p_receipt) <> 'object'
    OR p_reference IS NULL OR p_reference = ''
    OR p_receipt->>'status' IS DISTINCT FROM 'success'
    OR p_receipt->>'reference' IS DISTINCT FROM p_reference
    OR pg_catalog.upper(pg_catalog.btrim(COALESCE(p_receipt->>'currency', ''))) IS DISTINCT FROM 'NGN'
    OR COALESCE(p_receipt->>'amount', '') !~ '^[1-9][0-9]{0,14}$'
    OR COALESCE(p_receipt->>'requested_amount', '') !~ '^[1-9][0-9]{0,14}$' THEN
    RETURN NULL;
  END IF;

  v_charged := (p_receipt->>'amount')::bigint;
  v_requested := (p_receipt->>'requested_amount')::bigint;
  IF v_requested <> p_expected_minor THEN
    RETURN NULL;
  END IF;
  IF v_charged = v_requested THEN
    RETURN 0;
  END IF;
  IF v_charged < v_requested
    OR COALESCE(p_receipt->>'fees', '') !~ '^[1-9][0-9]{0,14}$' THEN
    RETURN NULL;
  END IF;

  v_fee := (p_receipt->>'fees')::bigint;
  IF v_charged - v_requested <> v_fee THEN
    RETURN NULL;
  END IF;

  IF (p_receipt ? 'subaccount') OR (p_receipt ? 'fees_split') THEN
    IF NOT (p_receipt ? 'subaccount') THEN
      RETURN NULL;
    END IF;
    v_subaccount := p_receipt->'subaccount';
    IF v_subaccount <> 'null'::jsonb AND jsonb_typeof(v_subaccount) <> 'object' THEN
      RETURN NULL;
    END IF;
    IF jsonb_typeof(v_subaccount) = 'object' THEN
      IF (v_subaccount ? 'subaccount_code')
        AND v_subaccount->'subaccount_code' <> 'null'::jsonb
        AND jsonb_typeof(v_subaccount->'subaccount_code') <> 'string' THEN
        RETURN NULL;
      END IF;
      v_subaccount_code := NULLIF(
        pg_catalog.btrim(COALESCE(v_subaccount->>'subaccount_code', '')),
        ''
      );
    END IF;

    v_fees_split := p_receipt->'fees_split';
    IF v_subaccount_code IS NOT NULL THEN
      IF jsonb_typeof(v_fees_split) <> 'object'
        OR COALESCE(v_fees_split->>'subaccount', '') !~ '^(0|[1-9][0-9]{0,14})$'
        OR COALESCE(v_fees_split->>'integration', '') !~ '^(0|[1-9][0-9]{0,14})$'
        OR COALESCE(v_fees_split->>'paystack', '') !~ '^(0|[1-9][0-9]{0,14})$' THEN
        RETURN NULL;
      END IF;
      v_sub_share := (v_fees_split->>'subaccount')::bigint;
      v_int_share := (v_fees_split->>'integration')::bigint;
      v_pay_share := (v_fees_split->>'paystack')::bigint;
      IF v_sub_share + v_int_share <> v_requested
        OR v_pay_share <> v_fee THEN
        RETURN NULL;
      END IF;
    ELSE
      IF v_fees_split IS NULL THEN
        RETURN NULL;
      END IF;
      IF v_fees_split <> 'null'::jsonb THEN
        IF jsonb_typeof(v_fees_split) <> 'object'
          OR COALESCE(v_fees_split->>'subaccount', '') <> '0' THEN
          RETURN NULL;
        END IF;
        IF (v_fees_split ? 'integration') AND v_fees_split->'integration' <> 'null'::jsonb THEN
          IF COALESCE(v_fees_split->>'integration', '') !~ '^(0|[1-9][0-9]{0,14})$' THEN
            RETURN NULL;
          END IF;
          v_int_share := (v_fees_split->>'integration')::bigint;
          IF v_int_share <> v_requested THEN
            RETURN NULL;
          END IF;
        END IF;
        IF (v_fees_split ? 'paystack') AND v_fees_split->'paystack' <> 'null'::jsonb THEN
          IF COALESCE(v_fees_split->>'paystack', '') !~ '^(0|[1-9][0-9]{0,14})$' THEN
            RETURN NULL;
          END IF;
          v_pay_share := (v_fees_split->>'paystack')::bigint;
          IF v_pay_share <> v_fee THEN
            RETURN NULL;
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN v_fee;
END;
$$;

REVOKE ALL ON FUNCTION private.paystack_unbound_checkout_customer_fee(jsonb, bigint, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.guard_unallocated_paid_order_capture()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  b_wallet private.paid_order_checkout_capture_bindings%ROWTYPE;
  customer_fee bigint;
  expected_minor bigint;
  unbound_eligible boolean;
BEGIN
  IF NEW.transaction_type <> 'payment' THEN RETURN NEW; END IF;
  NEW.gateway_response := NEW.gateway_response - 'baci_paystack_checkout_customer_fee_minor';
  IF TG_OP = 'UPDATE' AND OLD.gateway_response ? 'baci_paystack_checkout_customer_fee_minor' THEN
    -- A later callback or status transition may reference this payment,
    -- but cannot erase or rewrite the certified capture's money proof.
    IF NEW.order_id IS DISTINCT FROM OLD.order_id
      OR NEW.gateway_reference IS DISTINCT FROM OLD.gateway_reference
      OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.gateway IS DISTINCT FROM OLD.gateway
      OR NEW.currency IS DISTINCT FROM OLD.currency
      OR (NEW.gateway_response - 'baci_paystack_checkout_customer_fee_minor')
        IS DISTINCT FROM (OLD.gateway_response - 'baci_paystack_checkout_customer_fee_minor') THEN
      RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
    END IF;
    NEW.gateway_response := OLD.gateway_response;
    RETURN NEW;
  END IF;
  IF NEW.order_id IS NULL
    OR pg_catalog.lower(pg_catalog.btrim(COALESCE(NEW.gateway, ''))) <> 'paystack'
    OR NEW.status NOT IN ('pending','processing','success','completed') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
    WHERE reference = NEW.gateway_reference) THEN
    RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status AND OLD.order_id IS NOT DISTINCT FROM NEW.order_id
     AND OLD.gateway_reference IS NOT DISTINCT FROM NEW.gateway_reference THEN
    IF NEW.status IN ('success','completed')
      AND NEW.amount IS NOT NULL AND NEW.amount > 0
      AND pg_catalog.round(NEW.amount * 100) = NEW.amount * 100
      AND pg_catalog.upper(pg_catalog.btrim(COALESCE(NEW.currency, ''))) = 'NGN'
      AND COALESCE(NEW.metadata->>'transaction_type', '') IS DISTINCT FROM 'wallet_top_up'
      AND NOT EXISTS (
        SELECT 1 FROM private.paid_order_checkout_capture_bindings b
        WHERE b.reference = NEW.gateway_reference
      ) THEN
      expected_minor := pg_catalog.round(NEW.amount * 100)::bigint;
      customer_fee := private.paystack_unbound_checkout_customer_fee(
        NEW.gateway_response, expected_minor, NEW.gateway_reference
      );
      IF customer_fee IS NOT NULL AND customer_fee > 0 THEN
        IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
          RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
        END IF;
        NEW.gateway_response := NEW.gateway_response || jsonb_build_object(
          'amount', (NEW.gateway_response->>'amount')::bigint,
          'requested_amount', (NEW.gateway_response->>'requested_amount')::bigint,
          'fees', customer_fee,
          'baci_paystack_checkout_customer_fee_minor', customer_fee
        );
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status NOT IN ('success','completed') THEN RETURN NEW; END IF;

  SELECT * INTO b_wallet FROM private.paid_order_checkout_capture_bindings
    WHERE reference = NEW.gateway_reference AND integration_wallet_checkout;
  IF FOUND THEN
    customer_fee := private.paystack_amendment_checkout_fee(NEW.gateway_response, b_wallet.expected_amount_minor);
    IF customer_fee IS NULL OR pg_catalog.round(NEW.amount * 100) IS DISTINCT FROM b_wallet.expected_amount_minor::numeric THEN
      RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
    END IF;
    NEW.gateway_response := NEW.gateway_response - 'baci_paystack_checkout_customer_fee_minor';
    IF customer_fee > 0 THEN
      IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
      END IF;
      NEW.gateway_response := NEW.gateway_response || jsonb_build_object('baci_paystack_checkout_customer_fee_minor', customer_fee);
    END IF;
  ELSE
    unbound_eligible := NEW.amount IS NOT NULL AND NEW.amount > 0
      AND pg_catalog.round(NEW.amount * 100) = NEW.amount * 100
      AND pg_catalog.upper(pg_catalog.btrim(COALESCE(NEW.currency, ''))) = 'NGN'
      AND COALESCE(NEW.metadata->>'transaction_type', '') IS DISTINCT FROM 'wallet_top_up'
      AND NOT EXISTS (
        SELECT 1 FROM private.paid_order_checkout_capture_bindings b
        WHERE b.reference = NEW.gateway_reference
      );
    IF unbound_eligible THEN
      expected_minor := pg_catalog.round(NEW.amount * 100)::bigint;
      customer_fee := private.paystack_unbound_checkout_customer_fee(
        NEW.gateway_response, expected_minor, NEW.gateway_reference
      );
      IF customer_fee IS NOT NULL AND customer_fee > 0 THEN
        IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
          RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
        END IF;
        NEW.gateway_response := NEW.gateway_response || jsonb_build_object(
          'amount', (NEW.gateway_response->>'amount')::bigint,
          'requested_amount', (NEW.gateway_response->>'requested_amount')::bigint,
          'fees', customer_fee,
          'baci_paystack_checkout_customer_fee_minor', customer_fee
        );
      END IF;
    END IF;
  END IF;

  IF EXISTS (
      SELECT 1 FROM private.paid_order_checkout_capture_bindings b
      JOIN public.orders o ON o.id = b.order_id
      WHERE b.reference = NEW.gateway_reference AND (
        NEW.order_id IS DISTINCT FROM b.order_id
        OR o.payment_status NOT IN ('unpaid','pending') OR COALESCE(o.amount_paid,0) <> 0
        OR o.cancelled_at IS NOT NULL OR o.shipping_status NOT IN ('pending','processing')
        OR b.order_fingerprint IS DISTINCT FROM private.paid_order_checkout_fingerprint(o)
        OR NEW.gateway_response->>'reference' IS DISTINCT FROM b.reference
        OR NEW.gateway_response->>'currency' IS DISTINCT FROM b.currency
        OR (NOT b.integration_wallet_checkout AND NEW.gateway_response->>'amount' IS DISTINCT FROM b.expected_amount_minor::text)
        OR (NEW.gateway_response->>'integration' IS NOT NULL
          AND NEW.gateway_response->>'integration' IS DISTINCT FROM b.provider_integration_id::text)
      )
    )
    OR EXISTS (
      SELECT 1 FROM private.paid_order_amendments a
      JOIN private.paid_order_amendment_events e ON e.amendment_id = a.id AND e.event_type = 'confirmed'
      WHERE a.order_id = NEW.order_id AND e.details->>'captureId' IS DISTINCT FROM NEW.id::text
    ) THEN
    RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
  END IF;
  RETURN NEW;
END;
$$;
