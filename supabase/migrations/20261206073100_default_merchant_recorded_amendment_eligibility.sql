-- Use effective_paid_order_amendment_config so merchants without an explicit
-- override row evaluate paid-order item-change line eligibility with the
-- default merchant-recorded scenarios.
CREATE OR REPLACE FUNCTION private.paid_order_amendment_line_has_enabled_scenario(
  p_order_id uuid,p_line_id uuid
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.orders%ROWTYPE;
  item public.order_items%ROWTYPE;
  config private.paid_order_amendment_config%ROWTYPE;
  funding private.paid_order_verified_funding%ROWTYPE;
  verified_funding boolean;
  merchant_recorded boolean;
  has_credit_direct_capture boolean := false;
  fee_bearing_paystack boolean := false;
  bound_unallocated_count bigint := 0;
  usable_bound_unallocated_count bigint := 0;
  usable_bound_unallocated_amount bigint;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO item FROM public.order_items WHERE id = p_line_id AND order_id = p_order_id;
  IF NOT FOUND THEN RETURN false; END IF;
  config := private.effective_paid_order_amendment_config(o.merchant_id);
  IF NOT config.enabled OR COALESCE(cardinality(config.scenarios), 0) = 0 THEN RETURN false; END IF;
  merchant_recorded := private.merchant_recorded_amendments_enabled(config.scenarios);
  SELECT * INTO funding FROM private.paid_order_verified_funding WHERE order_id = o.id;
  verified_funding := FOUND AND NOT merchant_recorded;
  IF verified_funding THEN
    SELECT count(*),
      count(*) FILTER (WHERE currency = 'NGN' AND (
        (collection_method = 'bank_transfer' AND account_id = config.bank_account_id)
        OR (collection_method IN ('cash','pos') AND config.verified_cash_pos_enabled)
      )),
      min(amount_minor) FILTER (WHERE currency = 'NGN' AND (
        (collection_method = 'bank_transfer' AND account_id = config.bank_account_id)
        OR (collection_method IN ('cash','pos') AND config.verified_cash_pos_enabled)
      ))
    INTO bound_unallocated_count,
      usable_bound_unallocated_count, usable_bound_unallocated_amount
    FROM private.paid_order_bank_evidence
    WHERE merchant_id = o.merchant_id AND bound_order_id = o.id
      AND direction = 'incoming' AND allocation IS NULL;
    has_credit_direct_capture := private.verified_credit_direct_capture(o.id) IS NOT NULL;
  ELSIF NOT merchant_recorded THEN
    SELECT EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.order_id = o.id AND t.merchant_id = o.merchant_id
        AND t.transaction_type = 'payment' AND t.status = 'completed'
        AND t.gateway = 'paystack'
        AND t.gateway_response ? 'baci_paystack_checkout_customer_fee_minor'
    ) INTO fee_bearing_paystack;
  END IF;

  RETURN EXISTS (
    WITH enabled_scenarios AS MATERIALIZED (
      SELECT scenario,
        CASE WHEN verified_funding THEN pg_catalog.split_part(scenario, ':', 3)
          ELSE pg_catalog.split_part(scenario, ':', 2) END AS pool,
        CASE WHEN verified_funding THEN pg_catalog.split_part(scenario, ':', 4)
          ELSE pg_catalog.split_part(scenario, ':', 3) END AS direction
      FROM pg_catalog.unnest(config.scenarios) AS configured(scenario)
      WHERE scenario LIKE CASE WHEN verified_funding
        THEN 'verified_funds:credit_direct:%'
        WHEN merchant_recorded THEN 'merchant_recorded:%'
        ELSE 'paystack_integration_wallet:%' END
        AND scenario = CASE WHEN verified_funding
          THEN 'verified_funds:credit_direct:' || pg_catalog.split_part(scenario, ':', 3)
            || ':' || pg_catalog.split_part(scenario, ':', 4)
          ELSE (CASE WHEN merchant_recorded THEN 'merchant_recorded:'
            ELSE 'paystack_integration_wallet:' END) || pg_catalog.split_part(scenario, ':', 2)
            || ':' || pg_catalog.split_part(scenario, ':', 3)
        END
    ), candidates AS (
      SELECT enabled.pool,enabled.direction,COALESCE(v.price_override,p.price) AS price,p.id AS product_id
      FROM enabled_scenarios enabled
      JOIN public.products p ON enabled.pool = 'serialized_variant'
        AND p.merchant_id = o.merchant_id
      JOIN public.product_variants v ON v.product_id = p.id AND v.merchant_id = o.merchant_id
      WHERE item.variant_id IS NOT NULL AND item.product_offer_id IS NULL
        AND item.offer_line IS NOT TRUE AND item.offer_id IS NULL AND item.offer_id_snapshot IS NULL
        AND p.status = 'active' AND (merchant_recorded OR p.taxable IS FALSE) AND NOT v.is_inventory_anchor
        AND v.id <> item.variant_id
        AND COALESCE(NULLIF(v.inventory_tracking_policy, 'inherit'), p.inventory_tracking_policy, 'off')
          = 'serialized_strict'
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
        AND (SELECT COALESCE(NULLIF(old_variant.inventory_tracking_policy, 'inherit'),
            old_product.inventory_tracking_policy, 'off')
          FROM public.product_variants old_variant
          JOIN public.products old_product ON old_product.id = old_variant.product_id
            AND old_product.merchant_id = o.merchant_id
          WHERE old_variant.id = item.variant_id AND old_variant.product_id = item.product_id
            AND old_variant.merchant_id = o.merchant_id) = 'serialized_strict'
        AND (merchant_recorded OR (enabled.direction = 'upgrade' AND COALESCE(v.price_override, p.price) > item.price)
          OR (enabled.direction = 'downgrade' AND COALESCE(v.price_override, p.price) < item.price)
          OR (enabled.direction = 'equal' AND COALESCE(v.price_override, p.price) = item.price))

      UNION ALL

      SELECT enabled.pool,enabled.direction,offer.price,p.id
      FROM enabled_scenarios enabled
      JOIN public.product_offers offer ON enabled.pool = 'condition_offer'
        AND offer.merchant_id = o.merchant_id AND offer.status = 'active'
      JOIN public.products p ON p.id = offer.product_id AND p.merchant_id = o.merchant_id
      WHERE item.product_offer_id IS NOT NULL AND item.variant_id IS NULL
        AND p.status = 'active' AND (merchant_recorded OR p.taxable IS FALSE) AND offer.id <> item.product_offer_id
        AND offer.stock_quantity >= item.quantity
        AND EXISTS (SELECT 1 FROM public.product_offers old_offer
          JOIN public.products old_product ON old_product.id = old_offer.product_id
            AND old_product.merchant_id = o.merchant_id
          WHERE old_offer.id = item.product_offer_id AND old_offer.merchant_id = o.merchant_id
            AND old_offer.product_id = item.product_id
            AND old_offer.condition IS NOT DISTINCT FROM item.condition
            AND public.commerce_cart_condition_pool_is_quantity_managed(o.merchant_id, old_product.id)
            AND public.commerce_cart_condition_pool_is_quantity_managed(o.merchant_id, p.id))
        AND (merchant_recorded OR (enabled.direction = 'upgrade' AND offer.price > item.price)
          OR (enabled.direction = 'downgrade' AND offer.price < item.price)
          OR (enabled.direction = 'equal' AND offer.price = item.price))

      UNION ALL

      SELECT enabled.pool,enabled.direction,p.price,p.id
      FROM enabled_scenarios enabled
      JOIN public.products p ON enabled.pool = 'product_scalar'
        AND p.merchant_id = o.merchant_id AND p.status = 'active'
      JOIN public.products original ON original.id = item.product_id
        AND original.merchant_id = o.merchant_id
      WHERE item.variant_id IS NULL AND item.product_offer_id IS NULL
        AND item.offer_line IS NOT TRUE AND item.offer_id IS NULL AND item.offer_id_snapshot IS NULL
        AND original.manage_stock IS TRUE AND original.has_variants IS NOT TRUE
        AND original.inventory_anchor_variant_id IS NULL
        AND COALESCE(original.inventory_tracking_policy, 'off') = 'off'
        AND p.id <> original.id AND (merchant_recorded OR p.taxable IS FALSE) AND p.manage_stock IS TRUE
        AND p.stock_quantity >= item.quantity AND p.has_variants IS NOT TRUE
        AND p.inventory_anchor_variant_id IS NULL
        AND COALESCE(p.inventory_tracking_policy, 'off') = 'off'
        AND (merchant_recorded OR (enabled.direction = 'upgrade' AND p.price > item.price)
          OR (enabled.direction = 'downgrade' AND p.price < item.price)
          OR (enabled.direction = 'equal' AND p.price = item.price))
    )
    SELECT 1 FROM candidates candidate
    CROSS JOIN LATERAL (
      SELECT CASE WHEN merchant_recorded THEN (
        private.merchant_recorded_amendment_totals(o.id,item.id,candidate.price,candidate.product_id)->>'total'
      )::numeric ELSE o.total + (candidate.price - item.price) * item.quantity END AS revised_total
    ) price
    WHERE candidate.price >= 0 AND price.revised_total > 0 AND price.revised_total < 100000000
      AND (NOT merchant_recorded OR candidate.direction = CASE
        WHEN price.revised_total = o.total THEN 'equal'
        WHEN price.revised_total > o.total THEN 'upgrade'
        WHEN private.can_access_paid_order_amendment(o.merchant_id,'refund') THEN 'downgrade' END)
      AND (NOT verified_funding OR candidate.price >= item.price
        OR (config.verified_credit_direct_refunds_enabled
          AND funding.lender_amendment_approval_reference IS NOT NULL
          AND has_credit_direct_capture))
      AND (NOT verified_funding OR bound_unallocated_count <=
        CASE WHEN candidate.price > item.price THEN 1 ELSE 0 END)
      AND (NOT verified_funding OR candidate.price <= item.price OR
        (usable_bound_unallocated_count = 1 AND
          ((candidate.price - item.price) * item.quantity * 100)::bigint = usable_bound_unallocated_amount)
        OR (bound_unallocated_count = 0 AND config.staff_tender_enabled
          AND config.bank_account_id IS NOT NULL
          AND config.bank_evidence_cutover <= statement_timestamp()))
      AND (NOT fee_bearing_paystack OR candidate.price = item.price)
    LIMIT 1
  );
END;
$$;
REVOKE ALL ON FUNCTION private.paid_order_amendment_line_has_enabled_scenario(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
