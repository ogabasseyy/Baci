-- Preserve checkout capture for pre-existing pilot enrollments, including paused pilots.
-- New Change items enrollments leave ordinary checkout on its existing payment route.
ALTER TABLE private.paid_order_amendment_config
  ADD COLUMN IF NOT EXISTS checkout_capture_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE private.paid_order_amendment_config
  ALTER COLUMN checkout_capture_enabled SET DEFAULT false;

COMMENT ON COLUMN private.paid_order_amendment_config.checkout_capture_enabled IS
  'Set false to pause new checkout capture. Change items admission and refund recovery are independent.';

CREATE OR REPLACE FUNCTION public.claim_checkout_for_paid_order_amendment(
  p_order_id uuid, p_tracking_token text, p_gateway text, p_reference text,
  p_currency text, p_expected_amount_minor bigint,
  p_platform_fee_minor bigint DEFAULT NULL, p_retained_shipping_minor bigint DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.orders%ROWTYPE;
  v_merchant uuid;
  v_integration bigint;
  v_wallet_checkout boolean;
  v_capture_enabled boolean;
  v_checkout_held boolean;
  v_net_payable numeric;
  v_expected_amount_minor bigint;
BEGIN
  p_gateway := lower(btrim(p_gateway));
  p_currency := upper(btrim(p_currency));
  SELECT merchant_id INTO v_merchant FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN 'untracked'; END IF;
  -- Lock the config even when disabled so a concurrent enable is observed.
  -- Match amendment confirmation: config row, payment advisory lock, order row.
  SELECT paystack_integration_id,integration_wallet_checkout,checkout_capture_enabled
    INTO v_integration,v_wallet_checkout,v_capture_enabled
  FROM private.paid_order_amendment_config
  WHERE merchant_id = v_merchant
  FOR SHARE;
  v_capture_enabled := COALESCE(v_capture_enabled,false);
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0));
  -- A pending payment inherits the claim fence under the canonical paystack gateway.
  -- paystack_no_subaccount is a claim route, and both routes persist paystack.
  v_checkout_held := EXISTS (SELECT 1 FROM private.paid_order_amendments WHERE order_id = p_order_id)
    OR EXISTS (SELECT 1 FROM private.paid_order_checkout_claims WHERE order_id = p_order_id)
    OR EXISTS (
      SELECT 1
      FROM private.paid_order_checkout_capture_bindings binding
      JOIN public.transactions payment
        ON payment.order_id = binding.order_id AND payment.gateway_reference = binding.reference
      WHERE binding.order_id = p_order_id AND payment.merchant_id = v_merchant
        AND payment.transaction_type = 'payment' AND payment.gateway = 'paystack'
        AND payment.status IN ('pending', 'processing')
    );
  IF NOT v_capture_enabled AND NOT v_checkout_held THEN RETURN 'untracked'; END IF;
  SELECT * INTO o FROM public.orders WHERE id = p_order_id AND merchant_id = v_merchant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002'; END IF;
  IF p_tracking_token IS NULL OR NOT COALESCE(public.verify_order_tracking_token(p_order_id, p_tracking_token), false) THEN
    RAISE EXCEPTION 'checkout_proof_required' USING ERRCODE = '42501';
  END IF;
  IF v_checkout_held OR o.payment_status NOT IN ('unpaid', 'pending')
     OR o.shipping_status NOT IN ('pending', 'processing')
     OR o.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'amendment_payment_open';
  END IF;
  IF COALESCE(p_gateway, '') IN ('paystack_dva', 'paystack_bank_transfer') THEN
    RAISE EXCEPTION 'amendment_ineligible';
  END IF;
  IF p_gateway = 'paystack_no_subaccount' AND v_wallet_checkout IS NOT TRUE THEN
    RAISE EXCEPTION 'checkout_gateway_not_configured';
  END IF;
  v_net_payable := private.credit_direct_net_payable(
    o.id,
    o.merchant_id,
    o.total,
    o.amount_paid,
    o.wallet_amount_used,
    o.payment_status
  );
  v_expected_amount_minor := CASE
    WHEN COALESCE(p_gateway, '') = 'klump'
      THEN (pg_catalog.ceil(GREATEST(v_net_payable, 0))::bigint * 100)
    ELSE pg_catalog.round(v_net_payable * 100)::bigint
  END;
  IF p_expected_amount_minor IS NULL
     OR p_expected_amount_minor <> v_expected_amount_minor
     OR p_expected_amount_minor <= 0 THEN
    RAISE EXCEPTION 'amendment_ineligible';
  END IF;
  -- Non-Paystack gateways (BNPL, Korapay, Juicyway) and partial store-credit
  -- orders (wallet/savings) are ineligible for paid-order amendments; leave them
  -- untracked so ordinary checkout can initialize the net-payable amount.
  IF COALESCE(p_gateway, '') IN ('credit_direct', 'klump', 'korapay', 'juicyway')
     OR COALESCE(o.wallet_amount_used, 0) <> 0
     OR COALESCE(o.amount_paid, 0) <> 0
     OR pg_catalog.round(v_net_payable * 100)::bigint <> pg_catalog.round(o.total * 100)::bigint THEN
    RETURN 'untracked';
  END IF;
  -- Bind the exact gateway-generated reference that capture reconciliation will receive.
  IF v_integration IS NULL OR COALESCE(p_gateway,'') NOT IN ('paystack','paystack_no_subaccount')
     OR p_currency IS DISTINCT FROM 'NGN'
     OR p_reference IS NULL OR p_reference !~ '^BAC-[A-Z0-9]{12}$' THEN
    RAISE EXCEPTION 'amendment_ineligible';
  END IF;
  IF p_platform_fee_minor IS NOT NULL OR p_retained_shipping_minor IS NOT NULL THEN
    IF p_platform_fee_minor IS NULL OR p_platform_fee_minor NOT BETWEEN 0 AND p_expected_amount_minor
      OR p_retained_shipping_minor IS DISTINCT FROM least(
        pg_catalog.round(private.gigl_order_remaining_retained_shipping(o.id, o.merchant_id) * 100)::bigint,
        p_expected_amount_minor - p_platform_fee_minor)
    THEN RAISE EXCEPTION 'checkout_payment_details_changed'; END IF;
  END IF;
  INSERT INTO private.paid_order_checkout_claims(
    order_id, reference, gateway, currency, expected_amount_minor, order_version
  ) VALUES (o.id, p_reference, 'paystack', p_currency, p_expected_amount_minor, pg_catalog.md5(pg_catalog.to_jsonb(o)::text))
  ON CONFLICT (order_id) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'amendment_payment_open'; END IF;
  INSERT INTO private.paid_order_checkout_capture_bindings(
    reference, order_id, expected_amount_minor, currency, provider_integration_id, order_fingerprint, integration_wallet_checkout
  ) VALUES (p_reference, o.id, p_expected_amount_minor, p_currency, v_integration,
    private.paid_order_checkout_fingerprint(o), v_wallet_checkout);
  RETURN CASE WHEN v_wallet_checkout THEN 'claimed_integration' ELSE 'claimed' END;
END;
$$;
