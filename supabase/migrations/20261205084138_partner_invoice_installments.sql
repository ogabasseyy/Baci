-- Use the existing accepted handoff binding for installment eligibility.
-- The gateway receives only the subset of candidate order IDs eligible for
-- partner installments. Merchant and storefront invoice behavior stays intact.
CREATE FUNCTION public.partner_installment_order_ids(p_order_ids uuid[])
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.order_id
  FROM private.accepted_partner_orders AS a
  WHERE a.on_credit AND a.order_id = ANY(p_order_ids);
$$;

REVOKE ALL ON FUNCTION public.partner_installment_order_ids(uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.partner_installment_order_ids(uuid[])
  TO service_role;

-- Keep the verified payment, row-lock, replay and overpayment logic intact.
-- The existing function body lives in PostgreSQL and the change is applied
-- only against the exact eligibility predicate installed by the prior migration.
DO $$
DECLARE
  definition text := pg_catalog.pg_get_functiondef(
    'public.complete_merchant_invoice_partial_payment_v1(uuid,uuid,text,numeric,numeric,jsonb,text)'::regprocedure
  );
  guard constant text := 'OR v_order_recorded_by IS NULL';
BEGIN
  IF strpos(definition, guard) = 0 THEN
    RAISE EXCEPTION 'Unexpected invoice installment completion definition';
  END IF;
  EXECUTE replace(definition, guard,
    'OR (v_order_recorded_by IS NULL AND NOT private.is_accepted_partner_credit_order(p_order_id))');
END;
$$;

-- Keep fulfillment a merchant decision, and prevent status/lock changes
-- from starting fulfillment before an accepted partner invoice has a payment.
CREATE FUNCTION private.hold_unpaid_partner_invoice_shipping()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(NEW.amount_paid, 0) <= 0
    AND (
      (NEW.shipping_status IS DISTINCT FROM OLD.shipping_status
        AND NEW.shipping_status IN (
          'processing', 'shipped', 'picked_up', 'in_transit',
          'out_for_delivery', 'delivered', 'completed'
        ))
      OR (NEW.is_credit_order IS DISTINCT FROM OLD.is_credit_order AND NEW.is_credit_order)
      OR (NEW.shipment_booking_lock_token IS DISTINCT FROM OLD.shipment_booking_lock_token
        AND NEW.shipment_booking_lock_token IS NOT NULL)
    )
    AND private.is_accepted_partner_credit_order(NEW.id) THEN
    RAISE EXCEPTION 'partner_invoice_payment_required_for_shipping' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.hold_unpaid_partner_invoice_shipping()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER hold_unpaid_partner_invoice_shipping
  BEFORE UPDATE OF shipping_status, is_credit_order, shipment_booking_lock_token
  ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.hold_unpaid_partner_invoice_shipping();

CREATE OR REPLACE FUNCTION public.read_partner_order_tracking(
  p_merchant_id uuid,
  p_order_id uuid,
  p_connection_id text,
  p_route_proof jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_response jsonb;
BEGIN
  IF p_connection_id IS NULL OR p_connection_id !~ '^[a-z0-9][a-z0-9_-]{0,79}$'
     OR pg_column_size(p_route_proof) > 4096
     OR private.verify_shipping_quote_route_proof(
       p_route_proof, 'read_partner_order_tracking', p_order_id, p_merchant_id
     ) IS DISTINCT FROM true
     OR (p_route_proof->>'payload_text')::jsonb IS DISTINCT FROM jsonb_build_object(
       'connection_id', p_connection_id
     ) THEN
    RAISE EXCEPTION 'invalid_partner_tracking_proof' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'order_id', o.id,
    'partner_order_id', s.partner_order_id,
    'payment_status', COALESCE(o.payment_status, 'pending'),
    'shipping_status', COALESCE(o.shipping_status, 'pending'),
    'tracking', CASE WHEN nullif(btrim(o.shipping_provider), '') IS NOT NULL
        AND nullif(btrim(o.tracking_number), '') IS NOT NULL
      THEN jsonb_build_object('provider', o.shipping_provider, 'tracking_number', o.tracking_number)
      ELSE NULL END
  ) || CASE WHEN a.on_credit THEN jsonb_build_object('invoice_payment', jsonb_build_object(
      'total_minor', round(o.total * 100)::bigint,
      'amount_paid_minor', round(greatest(0, coalesce(o.amount_paid, 0)) * 100)::bigint,
      'balance_minor', round(greatest(0, o.total - coalesce(o.amount_paid, 0)) * 100)::bigint,
      'balance_due_on_delivery', coalesce(o.shipping_status IN ('delivered', 'completed'), false)
        AND o.total > coalesce(o.amount_paid, 0),
      'account', account.details
    )) ELSE '{}'::jsonb END INTO v_response
  FROM private.accepted_partner_orders AS a
  JOIN private.partner_order_submissions AS s ON s.id = a.submission_id
  JOIN public.orders AS o ON o.id = a.order_id AND o.merchant_id = s.merchant_id
  LEFT JOIN LATERAL (
    SELECT jsonb_build_object(
      'account_number', d.account_number,
      'account_name', d.account_name,
      'bank_name', d.bank_name,
      'expires_at', d.expires_at
    ) AS details
    FROM public.order_payment_accounts AS d
    WHERE a.on_credit AND d.order_id = o.id AND d.provider = 'paystack'
      AND d.expires_at > now() AND d.assignment_customer_email_source = 'verified'
      AND lower(btrim(d.assignment_customer_email)) = lower(btrim(o.customer_email))
      AND d.account_number IS NOT NULL AND d.account_name IS NOT NULL
      AND d.bank_name IS NOT NULL
      AND o.payment_status IN ('unpaid', 'pending', 'partially_paid')
      AND o.cancelled_at IS NULL AND o.shipping_status NOT IN ('cancelled', 'canceled')
      AND o.total > coalesce(o.amount_paid, 0)
    ORDER BY d.assigned_at DESC NULLS LAST, d.created_at DESC
    LIMIT 1
  ) AS account ON true
  WHERE a.order_id = p_order_id AND s.merchant_id = p_merchant_id
    AND s.connection_id = p_connection_id;
  RETURN v_response;
END;
$$;
