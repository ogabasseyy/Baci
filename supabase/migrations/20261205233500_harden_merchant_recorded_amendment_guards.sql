-- Harden merchant-recorded paid-order amendment eligibility guards, refund
-- review lock serialization, and condition_offer search filtering.

-- 1. Exclude fiscalized and static-PDF orders from merchant-recorded changes
-- until the flow can issue a corresponding revised fiscal document.
CREATE OR REPLACE FUNCTION private.merchant_recorded_order_funding(o public.orders)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN o.payment_status = 'paid'
      AND o.currency = 'NGN' AND o.total > 0
      AND o.amount_paid IS NOT DISTINCT FROM o.total
      AND o.firs_irn IS NULL AND o.firs_csid IS NULL
      AND o.firs_qr_code IS NULL AND o.invoice_pdf_url IS NULL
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

-- 2. Serialize opening provider-refund reconciliation reviews with
-- confirm_paid_order_amendment under the per-order payment lock so a review
-- cannot commit between the funding check and amendment settlement.
CREATE OR REPLACE FUNCTION private.lock_order_payment_for_refund_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.order_id IS NOT NULL
    AND NEW.resolved_at IS NULL
    AND NEW.issue_type IN (
      'provider_refund_outside_cancellation',
      'order_cancellation_refund_requires_review'
    ) THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('baci_order_payment:' || NEW.order_id::text, 0)
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.lock_order_payment_for_refund_review()
  FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER IF EXISTS lock_order_payment_for_refund_review ON public.reconciliation_review;
CREATE TRIGGER lock_order_payment_for_refund_review
  BEFORE INSERT ON public.reconciliation_review
  FOR EACH ROW EXECUTE FUNCTION private.lock_order_payment_for_refund_review();

-- 3. Align condition_offer search filtering with discovery and preview by
-- requiring line.variant_id IS NULL so mixed lines are not offered candidates
-- that preview rejects.
CREATE OR REPLACE FUNCTION public.search_paid_order_amendment_replacements(p_order_id uuid,p_line_id uuid,p_search text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  merchant uuid;
  order_branch uuid;
  line public.order_items%ROWTYPE;
  merchant_recorded boolean;
  search text := lower(btrim(p_search));
BEGIN
  SELECT o.merchant_id,o.branch_id INTO merchant,order_branch
  FROM public.orders o WHERE o.id = p_order_id;
  IF NOT FOUND OR NOT private.can_access_paid_order_amendment(merchant,'edit') THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;
  SELECT COALESCE((SELECT private.merchant_recorded_amendments_enabled(c.scenarios)
    FROM private.paid_order_amendment_config c WHERE c.merchant_id = merchant AND c.enabled),false)
    INTO merchant_recorded;
  IF search IS NULL OR length(search) NOT BETWEEN 2 AND 80 THEN
    RAISE EXCEPTION 'invalid_amendment_selection' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO line FROM public.order_items WHERE id = p_line_id AND order_id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002'; END IF;
  IF line.product_offer_id IS NULL
    AND (line.offer_line IS TRUE OR line.offer_id IS NOT NULL OR line.offer_id_snapshot IS NOT NULL)
  THEN RETURN '[]'::jsonb; END IF;
  RETURN (
    WITH matching AS (
      SELECT p.id,p.merchant_id,p.name,p.sku,p.price,p.status,p.taxable,p.manage_stock,
        p.has_variants,p.inventory_anchor_variant_id,p.inventory_tracking_policy,p.stock_quantity
      FROM public.products p WHERE p.merchant_id = merchant AND p.status = 'active'
        AND (merchant_recorded OR p.taxable = false) AND (strpos(lower(p.name),search)>0 OR strpos(lower(COALESCE(p.sku,'')),search)>0)
      ORDER BY p.name,p.id
    ), candidates AS (
      SELECT p.id,'product' kind,p.name label,p.price candidate_price,'product_scalar' pool,p.id product_id
      FROM matching p
      WHERE line.variant_id IS NULL AND line.product_offer_id IS NULL AND p.id <> line.product_id
        AND p.manage_stock IS TRUE AND p.has_variants IS NOT TRUE
        AND p.inventory_anchor_variant_id IS NULL AND COALESCE(p.inventory_tracking_policy,'off') = 'off'
        AND p.stock_quantity >= line.quantity
        AND EXISTS (SELECT 1 FROM public.products source
          WHERE source.id = line.product_id AND source.merchant_id = merchant
            AND source.manage_stock IS TRUE AND source.has_variants IS NOT TRUE
            AND source.inventory_anchor_variant_id IS NULL
            AND COALESCE(source.inventory_tracking_policy,'off') = 'off')
      UNION ALL
      SELECT v.id,'variant',p.name || COALESCE(' · ' || (
        SELECT string_agg(value,' / ' ORDER BY key) FROM jsonb_each_text(
          CASE WHEN jsonb_typeof(v.attributes) = 'object' THEN v.attributes ELSE '{}'::jsonb END)
      ),''),COALESCE(v.price_override,p.price),'serialized_variant',p.id
      FROM matching p JOIN public.product_variants v ON v.product_id = p.id AND v.merchant_id = merchant
      WHERE line.variant_id IS NOT NULL AND line.product_offer_id IS NULL AND v.id <> line.variant_id
        AND NOT v.is_inventory_anchor
        AND COALESCE(NULLIF(v.inventory_tracking_policy,'inherit'),p.inventory_tracking_policy,'off')
          = 'serialized_strict'
        AND EXISTS (SELECT 1 FROM public.products source
          JOIN public.product_variants source_variant ON source_variant.id = line.variant_id
            AND source_variant.product_id = source.id AND source_variant.merchant_id = merchant
          WHERE source.id = line.product_id AND source.merchant_id = merchant
            AND COALESCE(NULLIF(source_variant.inventory_tracking_policy,'inherit'),
              source.inventory_tracking_policy,'off') = 'serialized_strict'
            AND (SELECT count(*) FROM public.variant_inventory vi
              WHERE vi.order_item_id = line.id) = line.quantity
            AND (SELECT count(*) FROM public.variant_inventory vi
              WHERE vi.order_item_id = line.id AND vi.order_id = p_order_id
                AND vi.merchant_id = merchant AND vi.variant_id = line.variant_id
                AND vi.status = 'reserved' AND vi.reservation_expires_at IS NULL
                AND vi.sold_at IS NULL AND vi.branch_id IS NOT DISTINCT FROM order_branch)
              = line.quantity)
        AND (SELECT count(*) FROM (
          SELECT 1 FROM public.variant_inventory vi
          WHERE vi.variant_id = v.id AND vi.merchant_id = merchant AND vi.status = 'available'
            AND vi.order_id IS NULL AND vi.order_item_id IS NULL AND vi.sold_at IS NULL
            AND vi.branch_id IS NOT DISTINCT FROM order_branch
          LIMIT line.quantity
        ) available) >= line.quantity
      UNION ALL
      SELECT v.id,'condition_offer',p.name || ' · ' || v.condition,v.price,'condition_offer',p.id
      FROM matching p JOIN public.product_offers v ON v.product_id = p.id AND v.merchant_id = merchant
      WHERE line.product_offer_id IS NOT NULL AND line.variant_id IS NULL
        AND v.id <> line.product_offer_id
        AND v.status = 'active' AND v.stock_quantity >= line.quantity
        AND public.commerce_cart_condition_pool_is_quantity_managed(merchant,line.product_id)
        AND public.commerce_cart_condition_pool_is_quantity_managed(merchant,p.id)
        AND EXISTS (SELECT 1 FROM public.product_offers source_offer
          WHERE source_offer.id = line.product_offer_id AND source_offer.merchant_id = merchant
            AND source_offer.product_id = line.product_id
            AND source_offer.condition IS NOT DISTINCT FROM line.condition)
    ),
    eligible_order AS MATERIALIZED (
      SELECT o.id,o.merchant_id,o.total
      FROM public.orders o
      WHERE o.id = p_order_id AND o.merchant_id = merchant
        AND public.read_paid_order_amendment_workspace(o.id)->>'canStart' = 'true'
        AND o.shipping_status IN ('pending','processing') AND o.cancelled_at IS NULL
        AND o.shipment_id IS NULL AND o.tracking_number IS NULL
        AND o.shipment_booking_lock_token IS NULL
    ),
    -- Filter order, price, funding scenario, and replacement-pool eligibility before
    -- applying the result limit, as preview does.
    quotable AS (
      SELECT candidate.id,candidate.kind,candidate.label
      FROM candidates candidate
      JOIN eligible_order o ON true
      JOIN private.paid_order_amendment_config config ON config.merchant_id = merchant
      LEFT JOIN private.paid_order_verified_funding funding ON funding.order_id = o.id
      CROSS JOIN LATERAL (
        SELECT CASE WHEN merchant_recorded THEN (
          private.merchant_recorded_amendment_totals(o.id,line.id,candidate.candidate_price,candidate.product_id)->>'total'
        )::numeric ELSE o.total + (candidate.candidate_price - line.price) * line.quantity END AS total
      ) revised
      CROSS JOIN LATERAL (
        SELECT revised.total,((revised.total - o.total) * 100)::bigint AS delta
      ) amount
      WHERE config.enabled AND candidate.candidate_price >= 0
        AND amount.total > 0 AND amount.total < 100000000
        AND ((CASE WHEN merchant_recorded THEN 'merchant_recorded:'
          WHEN funding.order_id IS NOT NULL THEN 'verified_funds:credit_direct:'
          ELSE 'paystack_integration_wallet:' END) || candidate.pool || ':' ||
          CASE WHEN amount.delta = 0 THEN 'equal' WHEN amount.delta > 0 THEN 'upgrade'
            ELSE 'downgrade' END) = ANY(config.scenarios)
        AND (NOT merchant_recorded OR amount.delta >= 0 OR private.can_access_paid_order_amendment(merchant,'refund'))
        AND (merchant_recorded OR funding.order_id IS NULL OR (
          private.paid_order_verified_capture_digest(
            o.id,o.merchant_id,funding.capture_ids,o.total
          ) IS NOT DISTINCT FROM funding.capture_digest
          AND private.verified_credit_direct_capture(o.id) IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.transactions transaction_row
            WHERE transaction_row.order_id = o.id AND transaction_row.transaction_type = 'refund')
          AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions exception_row
            WHERE exception_row.order_id = o.id AND exception_row.returned_at IS NULL)
          AND (amount.delta >= 0 OR (config.verified_credit_direct_refunds_enabled
            AND funding.lender_amendment_approval_reference IS NOT NULL))
          AND NOT EXISTS (SELECT 1 FROM private.paid_order_bank_evidence evidence
            WHERE evidence.order_id = o.id AND evidence.allocation = 'unapplied')
          AND (SELECT count(*) FROM private.paid_order_bank_evidence evidence
            WHERE evidence.bound_order_id = o.id AND evidence.direction = 'incoming'
              AND evidence.allocation IS NULL)
            <= CASE WHEN amount.delta > 0 THEN 1 ELSE 0 END
          AND (amount.delta <= 0 OR EXISTS (
              SELECT 1 FROM private.paid_order_bank_evidence evidence
              WHERE evidence.merchant_id = o.merchant_id AND evidence.bound_order_id = o.id
                AND evidence.direction = 'incoming' AND evidence.allocation IS NULL
                AND evidence.currency = 'NGN' AND evidence.amount_minor = amount.delta
                AND ((evidence.collection_method = 'bank_transfer'
                    AND evidence.account_id = config.bank_account_id)
                  OR (evidence.collection_method IN ('cash','pos')
                    AND config.verified_cash_pos_enabled))
            ) OR (config.staff_tender_enabled AND config.bank_account_id IS NOT NULL
              AND config.bank_evidence_cutover <= statement_timestamp() AND NOT EXISTS (
              SELECT 1 FROM private.paid_order_bank_evidence evidence
              WHERE evidence.merchant_id = o.merchant_id AND evidence.bound_order_id = o.id
                AND evidence.direction = 'incoming' AND evidence.allocation IS NULL
            )))
        ))
        AND (merchant_recorded OR funding.order_id IS NULL OR amount.delta = 0 OR NOT EXISTS (
          SELECT 1 FROM public.transactions payment
          WHERE payment.order_id = o.id AND payment.merchant_id = o.merchant_id
            AND payment.transaction_type = 'payment' AND payment.status = 'completed'
            AND payment.gateway = 'paystack'
            AND payment.gateway_response ? 'baci_paystack_checkout_customer_fee_minor'
        ))
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(candidate) ORDER BY label,id),'[]'::jsonb)
    FROM (SELECT id,kind,label FROM quotable ORDER BY label,id LIMIT 30) candidate
  );
END;
$$;
