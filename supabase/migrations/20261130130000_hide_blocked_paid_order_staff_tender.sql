-- Do not advertise staff tender when another unresolved payment blocks allocation.
CREATE OR REPLACE FUNCTION private.add_paid_order_amendment_quote_options(p_quote jsonb,p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF (p_quote->>'adjustmentMinor')::bigint <> 0 AND EXISTS (
    SELECT 1 FROM public.transactions t
    WHERE t.id = (p_quote->>'captureId')::uuid AND t.order_id = p_order_id
      AND t.gateway_response ? 'baci_paystack_checkout_customer_fee_minor'
  ) THEN RAISE EXCEPTION 'scenario_disabled'; END IF;
  IF p_quote ? 'funding' AND (p_quote->>'adjustmentMinor')::bigint > 0
    AND p_quote->'bankEvidence' = '[]'::jsonb AND EXISTS (
      SELECT 1 FROM private.paid_order_amendment_config c
      JOIN public.orders o ON o.merchant_id = c.merchant_id
      WHERE o.id = p_order_id AND c.enabled AND c.staff_tender_enabled
        AND c.bank_account_id IS NOT NULL
        AND c.bank_evidence_cutover <= statement_timestamp()
        AND NOT EXISTS (
          SELECT 1 FROM private.paid_order_bank_evidence e
          WHERE (e.order_id = p_order_id AND e.allocation = 'unapplied')
            OR (e.bound_order_id = p_order_id AND e.allocation IS NULL
              AND e.amount_minor <> (p_quote->>'adjustmentMinor')::bigint)
        )
        AND NOT EXISTS (
          SELECT 1 FROM private.paid_order_checkout_capture_exceptions
          WHERE order_id = p_order_id AND returned_at IS NULL
        )
    ) THEN
    p_quote := p_quote || '{"canRecordStaffTopUp":true}'::jsonb;
  END IF;
  RETURN (SELECT p_quote || jsonb_build_object(
    'beforeLine',(p_quote->'beforeLine') || jsonb_build_object('variantName',i.variant_name),
    'afterLine',(p_quote->'afterLine') || jsonb_build_object('variantName',(
      SELECT string_agg(value,' / ' ORDER BY key)
      FROM jsonb_each_text(CASE WHEN jsonb_typeof(v.attributes) = 'object'
        THEN v.attributes ELSE '{}'::jsonb END)
      WHERE NULLIF(btrim(value),'') IS NOT NULL
    ))
  )
  FROM public.order_items i JOIN public.orders o ON o.id = i.order_id
  LEFT JOIN public.product_variants v ON v.id = (p_quote#>>'{afterLine,variantId}')::uuid
    AND v.merchant_id = o.merchant_id AND v.product_id = (p_quote#>>'{afterLine,productId}')::uuid
  WHERE i.order_id = p_order_id AND i.id = (p_quote#>>'{beforeLine,id}')::uuid);
END;
$$;
