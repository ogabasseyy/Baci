-- Add optional billing_company_name on orders so invoices and receipts can render
-- "{Company / Bank Name} for {Customer Name}" without mutating customer_name.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS billing_company_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_billing_company_name_length_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_billing_company_name_length_check
      CHECK (
        billing_company_name IS NULL
        OR (
          length(btrim(billing_company_name)) > 0
          AND length(btrim(billing_company_name)) <= 200
        )
      );
  END IF;
END
$$;

-- Match 20260903220400_revoke_orders_table_select_for_economics.sql:
-- table-level SELECT on public.orders is revoked from authenticated and anon,
-- so every newly added safe column must receive an explicit column SELECT grant.
GRANT SELECT (billing_company_name) ON TABLE public.orders TO authenticated, anon;

COMMENT ON COLUMN public.orders.billing_company_name IS
  'Optional financing bank or corporate entity name billed on behalf of the customer (rendered as "{billing_company_name} for {customer_name}" on invoices and receipts).';

-- Extend the manual-order document dispatch snapshot RPC so emailed invoices
-- and receipts include billing_company_name alongside customer_name.
CREATE OR REPLACE FUNCTION public.get_manual_order_document_snapshot(
  p_outbox_id uuid,
  p_claim_owner text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_outbox record;
  v_result jsonb;
BEGIN
  SELECT o.id, o.order_id, o.merchant_id
  INTO v_outbox
  FROM public.order_notification_outbox AS o
  WHERE o.id = p_outbox_id
    AND o.status = 'processing'
    AND o.locked_by = p_claim_owner
    AND o.event_type IN ('manual_order_invoice', 'manual_order_receipt');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'order', (SELECT row_to_json(ord) FROM (
      SELECT o.id, o.merchant_id, o.customer_id, o.recorded_by_user_id,
        o.import_job_id, o.external_source, o.order_number, o.created_at,
        o.transaction_date, o.invoice_issue_date, o.currency, o.total,
        o.subtotal, o.shipping_fee, o.tax_amount, o.discount_amount,
        o.amount_paid, o.payment_status, o.payment_method, o.shipping_status,
        o.billing_company_name, o.customer_name, o.customer_email,
        o.customer_phone, o.shipping_address, o.invoice_type_code,
        o.invoice_note, o.payment_due_date, o.payment_terms,
        o.buyer_reference, o.firs_irn, o.firs_csid, o.notes,
        (SELECT coalesce(json_agg(item ORDER BY item.id), '[]'::json) FROM (
          SELECT oi.id, oi.line_id, oi.name, oi.quantity, oi.price,
            oi.variant_name, oi.condition, oi.item_description,
            oi.assurance_fee, oi.unit_code, oi.line_extension_amount,
            oi.vat_category_code, oi.vat_rate, oi.vat_amount,
            oi.sellers_item_id
          FROM public.order_items AS oi
          WHERE oi.order_id = o.id
        ) AS item) AS order_items
      FROM public.orders AS o
      WHERE o.id = v_outbox.order_id AND o.merchant_id = v_outbox.merchant_id
    ) AS ord),
    'merchant', (SELECT row_to_json(m) FROM (
      SELECT m.id, m.slug, m.business_name, m.email_sender_name, m.logo_url,
        m.email, m.phone, m.support_email, m.support_phone,
        m.business_address, m.registered_address, m.cac_rc_number,
        m.tax_identification_number, m.legal_entity_name,
        m.vat_registration_status, m.vat_rate, m.bank_code,
        m.bank_account_number, m.bank_name, m.bank_account_name,
        m.brand_colors
      FROM public.merchants AS m
      WHERE m.id = v_outbox.merchant_id
    ) AS m),
    'tax_subtotals', (SELECT coalesce(json_agg(t ORDER BY t.id), '[]'::json) FROM (
      SELECT s.id, s.vat_category_code, s.vat_rate, s.taxable_amount,
        s.tax_amount, s.exemption_reason
      FROM public.order_tax_subtotals AS s
      WHERE s.order_id = v_outbox.order_id
    ) AS t),
    'transactions', (SELECT coalesce(json_agg(t ORDER BY t.created_at, t.id), '[]'::json) FROM (
      SELECT tr.id, tr.amount, tr.created_at, tr.description, tr.metadata,
        tr.gateway, tr.status, tr.transaction_type
      FROM public.transactions AS tr
      WHERE tr.order_id = v_outbox.order_id
        AND tr.transaction_type = 'payment'
        AND tr.status IN ('completed', 'success')
    ) AS t),
    'payment_accounts', (SELECT coalesce(json_agg(a ORDER BY a.created_at DESC NULLS LAST, a.account_number DESC, a.id DESC), '[]'::json) FROM (
      SELECT opa.id, opa.account_number, opa.bank_name, opa.account_name,
        opa.provider, opa.assignment_customer_email_source,
        opa.created_at, opa.assigned_at, opa.expires_at
      FROM public.order_payment_accounts AS opa
      WHERE opa.order_id = v_outbox.order_id
    ) AS a),
    'claim_domain', (SELECT d.domain FROM public.domains AS d
      WHERE d.merchant_id = v_outbox.merchant_id
        AND d.is_primary IS TRUE AND d.status = 'active'
      ORDER BY d.updated_at DESC NULLS LAST, d.created_at DESC NULLS LAST, d.id
      LIMIT 1)
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_manual_order_document_snapshot(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_manual_order_document_snapshot(uuid, text)
  TO service_role;
