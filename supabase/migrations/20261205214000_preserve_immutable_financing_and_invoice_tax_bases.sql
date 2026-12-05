CREATE OR REPLACE FUNCTION private.merchant_recorded_order_funding(o public.orders)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN o.payment_status = 'paid'
      AND o.currency = 'NGN' AND o.total > 0
      AND o.amount_paid IS NOT DISTINCT FROM o.total
      -- These contracts freeze the financed basket and settlement terms.
      AND NOT EXISTS (SELECT 1 FROM private.bank_card_offer_order_snapshots WHERE order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM private.uba_redvault_applications WHERE order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_claims WHERE order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
        WHERE order_id = o.id AND returned_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e
        WHERE (e.order_id = o.id AND e.allocation = 'unapplied')
          OR (e.bound_order_id = o.id AND e.allocation IS NULL))
      AND NOT EXISTS (SELECT 1 FROM public.reconciliation_review r
        WHERE r.order_id = o.id AND r.merchant_id = o.merchant_id AND r.resolved_at IS NULL
          AND r.issue_type IN ('provider_refund_outside_cancellation','order_cancellation_refund_requires_review'))
      AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.order_id = o.id
        AND (t.transaction_type = 'refund'
          OR (t.transaction_type = 'payment' AND t.status IN ('pending','processing'))))
    THEN private.paid_order_verified_capture_digest(o.id,o.merchant_id,
      ARRAY(SELECT t.id FROM public.transactions t WHERE t.order_id = o.id
        AND t.transaction_type = 'payment' AND t.status IN ('completed','success') ORDER BY t.id),
      o.total)
  END;
$$;

REVOKE ALL ON FUNCTION private.merchant_recorded_order_funding(public.orders)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.pin_merchant_recorded_amendment_document(p_inputs jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH amounts AS (
    SELECT (p_inputs#>>'{order,subtotal}')::numeric AS subtotal,
      (p_inputs#>>'{order,total}')::numeric AS total,
      COALESCE((p_inputs#>>'{order,shipping_fee}')::numeric,0)
        + COALESCE((p_inputs#>>'{order,gift_wrapping_fee}')::numeric,0)
        - COALESCE((p_inputs#>>'{order,discount_amount}')::numeric,0) AS fixed_amount,
      p_inputs#>>'{order,tax_basis}' AS tax_basis
  ), lines AS (
    SELECT line->>'vat_category_code' AS vat_category_code,
      COALESCE((line->>'vat_rate')::numeric,0) AS vat_rate,
      (line->>'line_extension_amount')::numeric AS extended_amount,
      COALESCE((line->>'vat_amount')::numeric,0) AS tax_amount
    FROM jsonb_array_elements(p_inputs->'items') line
  ), subtotals AS (
    SELECT vat_category_code,vat_rate,
      sum(extended_amount - CASE WHEN amounts.tax_basis = 'inclusive'
        OR (amounts.tax_basis IS NULL AND amounts.total = round(amounts.subtotal + amounts.fixed_amount,2))
        THEN tax_amount ELSE 0 END)
        -- Only an entirely outside-VAT document unambiguously assigns all
        -- fixed amounts to this category. Keep other breakdowns at line level.
        + CASE WHEN vat_category_code = 'O' AND NOT EXISTS (
            SELECT 1 FROM lines other WHERE other.vat_category_code IS DISTINCT FROM 'O'
          ) THEN amounts.fixed_amount ELSE 0 END AS taxable_amount,
      sum(tax_amount) AS tax_amount,
      CASE WHEN vat_category_code = 'O' THEN 'Outside scope of VAT' END AS exemption_reason
    FROM lines CROSS JOIN amounts
    WHERE vat_category_code IS NOT NULL
    GROUP BY vat_category_code,vat_rate,amounts.fixed_amount
  )
  SELECT p_inputs || jsonb_build_object('merchantRecordedPricing',true,'revisedTaxPinned',true,
    'taxSubtotals',COALESCE(
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.vat_category_code,t.vat_rate) FROM subtotals t),
      '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION private.pin_merchant_recorded_amendment_document(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
