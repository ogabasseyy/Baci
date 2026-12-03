-- Keep workspace eligibility aligned with an actually previewable price direction.
CREATE OR REPLACE FUNCTION private.paid_order_amendment_line_has_enabled_scenario(
  p_order_id uuid,p_line_id uuid
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.orders%ROWTYPE;
  item public.order_items%ROWTYPE;
  config private.paid_order_amendment_config%ROWTYPE;
  funding private.paid_order_verified_funding%ROWTYPE;
  verified_funding boolean;
  bound_unallocated_count bigint := 0;
  candidate record;
  next_total numeric;
  delta_minor bigint;
  scenario text;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id;
  SELECT * INTO item FROM public.order_items WHERE id = p_line_id AND order_id = p_order_id;
  SELECT * INTO config FROM private.paid_order_amendment_config WHERE merchant_id = o.merchant_id;
  SELECT * INTO funding FROM private.paid_order_verified_funding WHERE order_id = o.id;
  verified_funding := FOUND;
  IF verified_funding THEN
    SELECT count(*) INTO bound_unallocated_count FROM private.paid_order_bank_evidence
    WHERE bound_order_id = o.id AND direction = 'incoming' AND allocation IS NULL;
  END IF;

  FOR candidate IN
    SELECT 'serialized_variant'::text AS pool,COALESCE(v.price_override,p.price) AS price
    FROM public.products p
    JOIN public.product_variants v ON v.product_id = p.id AND v.merchant_id = o.merchant_id
    WHERE item.variant_id IS NOT NULL AND item.product_offer_id IS NULL
      AND item.offer_line IS NOT TRUE AND item.offer_id IS NULL AND item.offer_id_snapshot IS NULL
      AND p.status = 'active' AND p.taxable IS FALSE AND NOT v.is_inventory_anchor
      AND v.id <> item.variant_id
      AND COALESCE(NULLIF(v.inventory_tracking_policy,'inherit'),p.inventory_tracking_policy,'off')
        = 'serialized_strict'
      AND (SELECT COALESCE(NULLIF(old_variant.inventory_tracking_policy,'inherit'),
          old_product.inventory_tracking_policy,'off')
        FROM public.product_variants old_variant
        JOIN public.products old_product ON old_product.id = old_variant.product_id
          AND old_product.merchant_id = o.merchant_id
        WHERE old_variant.id = item.variant_id AND old_variant.product_id = item.product_id
          AND old_variant.merchant_id = o.merchant_id) = 'serialized_strict'
      AND (SELECT count(*) FROM public.variant_inventory vi
        WHERE vi.order_item_id = item.id) = item.quantity
      AND (SELECT count(*) FROM public.variant_inventory vi
        WHERE vi.order_item_id = item.id AND vi.order_id = o.id AND vi.merchant_id = o.merchant_id
          AND vi.variant_id = item.variant_id AND vi.status = 'reserved'
          AND vi.reservation_expires_at IS NULL AND vi.sold_at IS NULL
          AND vi.branch_id IS NOT DISTINCT FROM o.branch_id) = item.quantity
      AND (SELECT count(*) FROM (
        SELECT 1 FROM public.variant_inventory vi WHERE vi.variant_id = v.id
          AND vi.merchant_id = o.merchant_id AND vi.status = 'available'
          AND vi.order_id IS NULL AND vi.order_item_id IS NULL AND vi.sold_at IS NULL
          AND vi.branch_id IS NOT DISTINCT FROM o.branch_id
        LIMIT item.quantity
      ) available) = item.quantity
    UNION ALL
    SELECT 'condition_offer'::text,offer.price
    FROM public.products p
    JOIN public.product_offers offer ON offer.product_id = p.id AND offer.merchant_id = o.merchant_id
    WHERE item.product_offer_id IS NOT NULL AND item.variant_id IS NULL
      AND p.status = 'active' AND p.taxable IS FALSE AND offer.status = 'active'
      AND offer.id <> item.product_offer_id AND offer.stock_quantity >= item.quantity
      AND EXISTS (SELECT 1 FROM public.product_offers old_offer
        JOIN public.products old_product ON old_product.id = old_offer.product_id
          AND old_product.merchant_id = o.merchant_id
        WHERE old_offer.id = item.product_offer_id AND old_offer.merchant_id = o.merchant_id
          AND old_offer.product_id = item.product_id
          AND old_offer.condition IS NOT DISTINCT FROM item.condition
          AND public.commerce_cart_condition_pool_is_quantity_managed(o.merchant_id,old_product.id)
          AND public.commerce_cart_condition_pool_is_quantity_managed(o.merchant_id,p.id))
    UNION ALL
    SELECT 'product_scalar'::text,p.price
    FROM public.products p
    JOIN public.products original ON original.id = item.product_id
      AND original.merchant_id = o.merchant_id
    WHERE item.variant_id IS NULL AND item.product_offer_id IS NULL
      AND item.offer_line IS NOT TRUE AND item.offer_id IS NULL AND item.offer_id_snapshot IS NULL
      AND original.manage_stock IS TRUE AND original.has_variants IS NOT TRUE
      AND original.inventory_anchor_variant_id IS NULL
      AND COALESCE(original.inventory_tracking_policy,'off') = 'off'
      AND p.id <> original.id AND p.merchant_id = o.merchant_id AND p.status = 'active'
      AND p.taxable IS FALSE AND p.manage_stock IS TRUE AND p.stock_quantity >= item.quantity
      AND p.has_variants IS NOT TRUE AND p.inventory_anchor_variant_id IS NULL
      AND COALESCE(p.inventory_tracking_policy,'off') = 'off'
  LOOP
    IF candidate.price < 0 THEN CONTINUE; END IF;
    next_total := o.total + (candidate.price - item.price) * item.quantity;
    IF next_total <= 0 OR next_total >= 100000000 THEN CONTINUE; END IF;
    delta_minor := ((next_total - o.total) * 100)::bigint;
    IF verified_funding AND delta_minor < 0 AND (
      NOT config.verified_credit_direct_refunds_enabled
      OR funding.lender_amendment_approval_reference IS NULL
      OR private.verified_credit_direct_capture(o.id) IS NULL
    ) THEN CONTINUE; END IF;
    IF verified_funding AND bound_unallocated_count >
      (CASE WHEN delta_minor > 0 THEN 1 ELSE 0 END) THEN CONTINUE; END IF;
    scenario := CASE WHEN verified_funding THEN 'verified_funds:credit_direct:'
      ELSE 'paystack_integration_wallet:' END || candidate.pool || ':' ||
      CASE WHEN delta_minor = 0 THEN 'equal'
        WHEN delta_minor > 0 THEN 'upgrade' ELSE 'downgrade' END;
    IF scenario = ANY(config.scenarios) THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION private.paid_order_amendment_line_has_enabled_scenario(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.read_paid_order_amendment_workspace(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.orders%ROWTYPE;
  result jsonb;
  edit_allowed boolean;
  refund_allowed boolean;
  a private.paid_order_amendments%ROWTYPE;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002'; END IF;
  result := public.read_paid_order_amendment(p_order_id);
  edit_allowed := private.can_access_paid_order_amendment(o.merchant_id,'edit');
  refund_allowed := edit_allowed AND private.can_access_paid_order_amendment(o.merchant_id,'refund');
  SELECT * INTO a FROM private.paid_order_amendments WHERE order_id = o.id;
  RETURN result || jsonb_build_object(
    'canStart',edit_allowed AND a.id IS NULL AND (
      (NOT EXISTS (SELECT 1 FROM private.paid_order_verified_funding WHERE order_id = o.id)
        AND o.source = 'online_store')
      OR (EXISTS (SELECT 1 FROM private.paid_order_verified_funding WHERE order_id = o.id)
        AND private.verified_credit_direct_capture(o.id) IS NOT NULL)
    )
      AND (EXISTS (SELECT 1 FROM private.paid_order_verified_funding WHERE order_id = o.id)
        OR COALESCE(o.payment_method,'') IN ('card','paystack'))
      AND COALESCE(o.currency,'') = 'NGN'
      AND o.payment_status = 'paid' AND o.total > 0
      AND o.amount_paid IS NOT DISTINCT FROM o.total
      AND COALESCE(o.wallet_amount_used,0) = 0
      AND COALESCE(o.discount_amount,0) = 0
      AND COALESCE(o.tax_amount,0) = 0
      AND COALESCE(o.shipping_fee,0) = 0
      AND COALESCE(o.gift_wrapping_fee,0) = 0
      AND o.selected_quote_id IS NULL
      AND o.firs_irn IS NULL AND o.firs_csid IS NULL AND o.invoice_pdf_url IS NULL
      AND o.subtotal IS NOT DISTINCT FROM o.total
      AND NOT EXISTS (SELECT 1 FROM public.order_items i WHERE i.order_id = o.id
        AND (COALESCE(i.has_assurance,false) OR COALESCE(i.assurance_fee,0) <> 0
          OR COALESCE(i.vat_amount,0) <> 0 OR COALESCE(i.vat_rate,0) <> 0
          OR (i.line_extension_amount IS NOT NULL
            AND i.line_extension_amount <> i.price * i.quantity)))
      AND (SELECT sum(i.price * i.quantity) FROM public.order_items i WHERE i.order_id = o.id)
        IS NOT DISTINCT FROM o.total
      AND o.shipping_status IN ('pending','processing')
      AND o.cancelled_at IS NULL AND o.shipment_id IS NULL AND o.tracking_number IS NULL
      AND o.shipment_booking_lock_token IS NULL
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_claims
        WHERE order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.order_id = o.id
        AND t.transaction_type = 'payment' AND t.status IN ('pending','processing'))
      AND (
        (
          NOT EXISTS (SELECT 1 FROM private.paid_order_verified_funding
            WHERE order_id = o.id)
          AND (SELECT count(*) FROM public.transactions t WHERE t.order_id = o.id
            AND (t.transaction_type = 'refund' OR (t.transaction_type = 'payment'
              AND t.status IN ('success','completed','refund_pending','refunded')))) = 1
          AND EXISTS (SELECT 1 FROM public.transactions t
            WHERE t.order_id = o.id AND t.merchant_id = o.merchant_id
              AND t.transaction_type = 'payment' AND t.status = 'completed'
              AND t.currency = 'NGN' AND t.amount = o.total AND t.gateway = 'paystack'
              AND t.gateway_reference IS NOT NULL AND t.gateway_response->>'channel' = 'card'
              AND EXISTS (SELECT 1 FROM public.merchant_settlements s
                WHERE s.source_type = 'order' AND s.source_id = o.id
                  AND s.merchant_id = o.merchant_id AND s.gateway = 'paystack'
                  AND s.gateway_reference = t.gateway_reference AND s.gross_amount = t.amount
                  AND s.metadata->>'paystack_collection' = 'integration'
                  AND s.status IN ('pending','processing','settled')))
        )
        OR (
          EXISTS (SELECT 1 FROM private.paid_order_verified_funding f
            WHERE f.order_id = o.id
              AND private.paid_order_verified_capture_digest(
                o.id,o.merchant_id,f.capture_ids,o.total
              ) IS NOT DISTINCT FROM f.capture_digest)
          AND private.verified_credit_direct_capture(o.id) IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.order_id = o.id
            AND t.transaction_type = 'refund')
          AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
            WHERE order_id = o.id AND returned_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM private.paid_order_bank_evidence
            WHERE order_id = o.id AND allocation = 'unapplied')
          AND (SELECT count(*) FROM private.paid_order_bank_evidence
            WHERE bound_order_id = o.id AND direction = 'incoming' AND allocation IS NULL) <= 1
        )
      )
      AND EXISTS (SELECT 1 FROM private.paid_order_amendment_config config
        WHERE config.merchant_id = o.merchant_id AND config.enabled
          AND EXISTS (SELECT 1 FROM public.order_items i
            JOIN public.products p ON p.id = i.product_id AND p.merchant_id = o.merchant_id
            WHERE i.order_id = o.id AND (
              (i.product_offer_id IS NOT NULL AND i.variant_id IS NULL)
              OR (i.variant_id IS NOT NULL AND i.product_offer_id IS NULL
                AND i.offer_line IS NOT TRUE AND i.offer_id IS NULL AND i.offer_id_snapshot IS NULL)
              OR (i.variant_id IS NULL AND i.product_offer_id IS NULL
                AND i.offer_line IS NOT TRUE AND i.offer_id IS NULL AND i.offer_id_snapshot IS NULL)
            ) AND private.paid_order_amendment_line_has_enabled_scenario(o.id,i.id))),
    'canEdit',edit_allowed,'canRefund',refund_allowed,
    'isVerifiedFunding', COALESCE(a.settlement_route = 'verified_funds',false),
    'verifiedCreditDirectRefund', refund_allowed AND a.settlement_route = 'verified_funds'
      AND a.state = 'awaiting_refund' AND private.verified_credit_direct_capture(o.id) IS NOT NULL
      AND EXISTS (SELECT 1 FROM private.paid_order_verified_refund_evidence
        WHERE order_id = o.id AND purpose = 'downgrade' AND transaction_id IS NULL),
    'canOpenVerifiedCancellation', refund_allowed AND a.settlement_route = 'verified_funds'
      AND a.state = 'settled' AND NOT a.hold_fulfillment AND o.cancelled_at IS NULL
      AND o.shipping_status IN ('pending','processing') AND o.shipment_id IS NULL
      AND o.tracking_number IS NULL AND o.shipment_booking_lock_token IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.order_id = o.id
        AND t.status IN ('pending','processing','refund_pending'))
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
        WHERE order_id = o.id AND returned_at IS NULL)
      AND private.verified_credit_direct_capture(o.id) IS NOT NULL
      AND EXISTS (SELECT 1 FROM private.paid_order_amendment_config WHERE merchant_id = o.merchant_id
        AND enabled AND verified_credit_direct_refunds_enabled),
    'verifiedCancellationPending', refund_allowed AND a.settlement_route = 'verified_funds'
      AND a.state = 'settled' AND a.hold_fulfillment AND EXISTS (
        SELECT 1 FROM private.paid_order_amendment_events
        WHERE amendment_id = a.id AND event_type = 'verified_cancellation_opened'),
    'verifiedCancellationReady', refund_allowed AND a.settlement_route = 'verified_funds'
      AND a.state = 'settled' AND a.hold_fulfillment
      AND o.cancelled_at IS NULL AND o.shipping_status IN ('pending','processing')
      AND o.shipment_id IS NULL AND o.tracking_number IS NULL AND o.shipment_booking_lock_token IS NULL
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e
        WHERE (e.order_id = o.id AND e.allocation = 'unapplied')
          OR (e.bound_order_id = o.id AND e.allocation IS NULL))
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
        WHERE order_id = o.id AND returned_at IS NULL)
      AND (o.total * 100)::bigint = (
        SELECT COALESCE(sum(amount_minor),0) FROM private.paid_order_verified_refund_evidence
        WHERE order_id = o.id AND purpose = 'cancellation' AND transaction_id IS NULL),
    'confirmationKey',CASE WHEN edit_allowed AND a.actor_id = auth.uid() THEN a.idempotency_key END,
    'customer',private.paid_order_amendment_customer_status(o.id),
    'refunds',CASE WHEN refund_allowed THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id',r.id,'state',r.state,'amountMinor',r.amount_minor,
        'preflightReview',r.preflight_review) ORDER BY r.created_at DESC,r.id DESC)
      FROM private.paid_order_amendment_refunds r WHERE r.amendment_id = a.id
    ),'[]'::jsonb) ELSE '[]'::jsonb END,
    'bankEvidence',CASE WHEN edit_allowed AND a.id IS NOT NULL THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id',q.id,'amountMinor',q.amount_minor,'status',q.allocation,
        'transactionId',q.transaction_id,'occurredAt',q.occurred_at,'method',q.collection_method))
      FROM (SELECT e.* FROM private.paid_order_bank_evidence e
        WHERE e.merchant_id = o.merchant_id AND e.direction = 'incoming' AND (
          (e.order_id = o.id AND e.allocation IN ('unapplied','top_up'))
          OR (e.allocation IS NULL AND e.bound_order_id = o.id)
        ) ORDER BY e.occurred_at DESC,e.id LIMIT 30) q
    ),'[]'::jsonb) ELSE '[]'::jsonb END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.read_paid_order_amendment_workspace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_paid_order_amendment_workspace(uuid) TO authenticated, service_role;
