-- Harden merchant/staff RLS on order_insurance_policies (split read vs write
-- permissions so staff without orders:view cannot read customer PII and staff
-- without orders:edit cannot delete policies), reclaim stale unstarted
-- processing claims, and clear stale provider fields on failed-row retry.

-- 1. Replace the overly permissive FOR ALL policy with granular permission checks.
DROP POLICY IF EXISTS "Merchants and staff can manage their order insurance policies"
  ON "public"."order_insurance_policies";

DROP POLICY IF EXISTS "Merchant owners and order-view staff can view order insurance policies"
  ON "public"."order_insurance_policies";
CREATE POLICY "Merchant owners and order-view staff can view order insurance policies"
  ON "public"."order_insurance_policies"
  FOR SELECT
  TO "authenticated"
  USING (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'view'::"text"
    )
    OR "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  );

DROP POLICY IF EXISTS "Merchant owners and order-edit staff can insert order insurance policies"
  ON "public"."order_insurance_policies";
CREATE POLICY "Merchant owners and order-edit staff can insert order insurance policies"
  ON "public"."order_insurance_policies"
  FOR INSERT
  TO "authenticated"
  WITH CHECK (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  );

DROP POLICY IF EXISTS "Merchant owners and order-edit staff can update order insurance policies"
  ON "public"."order_insurance_policies";
CREATE POLICY "Merchant owners and order-edit staff can update order insurance policies"
  ON "public"."order_insurance_policies"
  FOR UPDATE
  TO "authenticated"
  USING (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  )
  WITH CHECK (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  );

DROP POLICY IF EXISTS "Merchant owners and order-edit staff can delete order insurance policies"
  ON "public"."order_insurance_policies";
CREATE POLICY "Merchant owners and order-edit staff can delete order insurance policies"
  ON "public"."order_insurance_policies"
  FOR DELETE
  TO "authenticated"
  USING (
    "public"."check_staff_permission"(
      (SELECT "auth"."uid"()),
      "merchant_id",
      'orders'::"text",
      'edit'::"text"
    )
  );

-- 2. Reclaim stale unstarted processing claims (> 2 min without request/policy id)
--    using the original idempotency reference, and clear provider/hosted columns
--    when retrying a failed customer_activation row.
CREATE OR REPLACE FUNCTION "public"."claim_customer_insurance_activation"(
  "p_order_id" "uuid",
  "p_order_item_id" "uuid",
  "p_reference_id" "text",
  "p_mycover_product_id" "text",
  "p_provider_name" "text",
  "p_items_insured" "jsonb"
)
RETURNS "jsonb"
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_order RECORD;
  v_item RECORD;
  v_existing RECORD;
  v_failed_id uuid;
  v_retry_ref text;
  v_reclaim_ref text;
  v_policy_id uuid;
  v_premium numeric(12,2);
  v_provider text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT
    o.id,
    o.merchant_id,
    o.customer_id,
    o.customer_name,
    o.customer_email,
    o.customer_phone,
    o.shipping_address,
    o.payment_status,
    o.shipping_status
  INTO v_order
  FROM public.orders o
  JOIN public.customers c ON c.id = o.customer_id
  WHERE o.id = p_order_id
    AND c.user_id = v_user_id
  FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  IF pg_catalog.lower(COALESCE(v_order.payment_status, '')) <> 'paid' THEN
    RAISE EXCEPTION 'order_not_paid';
  END IF;

  IF pg_catalog.lower(COALESCE(v_order.shipping_status, '')) NOT IN ('delivered', 'completed') THEN
    RAISE EXCEPTION 'order_not_delivered';
  END IF;

  SELECT
    oi.id,
    oi.price,
    oi.assurance_fee,
    oi.has_assurance
  INTO v_item
  FROM public.order_items oi
  WHERE oi.id = p_order_item_id
    AND oi.order_id = p_order_id;

  IF NOT FOUND OR v_item.has_assurance IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'assured_item_not_found';
  END IF;

  v_premium := COALESCE(
    NULLIF(v_item.assurance_fee, 0),
    pg_catalog.round(COALESCE(v_item.price, 0) * 0.05, 2)
  );
  v_provider := COALESCE(
    NULLIF(pg_catalog.btrim(p_provider_name), ''),
    'Sovereign Trust Insurance Plc'
  );

  SELECT
    p.id,
    p.status,
    p.mycover_reference_id,
    p.mycover_request_id,
    p.mycover_policy_id,
    p.inspection_link,
    p.claim_link,
    p.updated_at,
    p.created_at
  INTO v_existing
  FROM public.order_insurance_policies p
  WHERE p.order_id = p_order_id
    AND p.order_item_id = p_order_item_id
    AND p.status NOT IN ('failed', 'cancelled')
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status = 'processing'
       AND NULLIF(pg_catalog.btrim(COALESCE(v_existing.mycover_request_id, '')), '') IS NULL
       AND NULLIF(pg_catalog.btrim(COALESCE(v_existing.mycover_policy_id, '')), '') IS NULL
       AND COALESCE(v_existing.updated_at, v_existing.created_at)
           <= pg_catalog.now() - INTERVAL '2 minutes' THEN
      v_reclaim_ref := COALESCE(
        NULLIF(pg_catalog.btrim(v_existing.mycover_reference_id), ''),
        p_reference_id
      );

      UPDATE public.order_insurance_policies
      SET
        mycover_product_id = p_mycover_product_id,
        mycover_reference_id = v_reclaim_ref,
        coverage_amount = COALESCE(v_item.price, 0),
        premium_amount = v_premium,
        provider_name = v_provider,
        items_insured = COALESCE(p_items_insured, '{}'::jsonb),
        activation_failure_reason = NULL,
        updated_at = pg_catalog.now()
      WHERE id = v_existing.id;

      RETURN pg_catalog.jsonb_build_object(
        'already_exists', false,
        'policy_id', v_existing.id,
        'status', 'processing',
        'mycover_reference_id', v_reclaim_ref,
        'mycover_request_id', NULL,
        'inspection_link', NULL,
        'claim_link', NULL
      );
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'already_exists', true,
      'policy_id', v_existing.id,
      'status', v_existing.status,
      'mycover_reference_id', v_existing.mycover_reference_id,
      'mycover_request_id', v_existing.mycover_request_id,
      'inspection_link', v_existing.inspection_link,
      'claim_link', v_existing.claim_link
    );
  END IF;

  SELECT p.id
  INTO v_failed_id
  FROM public.order_insurance_policies p
  WHERE p.order_id = p_order_id
    AND p.order_item_id = p_order_item_id
    AND p.source = 'customer_activation'
    AND p.status = 'failed'
  ORDER BY p.created_at DESC NULLS LAST, p.id DESC
  LIMIT 1
  FOR UPDATE;

  IF v_failed_id IS NOT NULL THEN
    v_retry_ref := p_reference_id || '-r'
      || pg_catalog.floor(extract(epoch FROM pg_catalog.clock_timestamp()) * 1000)::bigint::text;

    UPDATE public.order_insurance_policies
    SET
      mycover_product_id = p_mycover_product_id,
      mycover_reference_id = v_retry_ref,
      mycover_request_id = NULL,
      mycover_policy_id = NULL,
      mycover_policy_number = NULL,
      mycover_purchase_id = NULL,
      mycover_customer_id = NULL,
      certificate_url = NULL,
      policy_start_date = NULL,
      policy_expiry_date = NULL,
      inspection_link = NULL,
      claim_link = NULL,
      inspection_status = 'pending',
      activation_reminder_sent_at = NULL,
      expiry_reminder_sent_at = NULL,
      claim_status = NULL,
      claim_id = NULL,
      claim_stage = NULL,
      claim_progress = NULL,
      claim_comment = NULL,
      activation_failure_reason = NULL,
      coverage_amount = COALESCE(v_item.price, 0),
      premium_amount = v_premium,
      provider_name = v_provider,
      items_insured = COALESCE(p_items_insured, '{}'::jsonb),
      status = 'processing',
      updated_at = pg_catalog.now()
    WHERE id = v_failed_id;

    RETURN pg_catalog.jsonb_build_object(
      'already_exists', false,
      'policy_id', v_failed_id,
      'status', 'processing',
      'mycover_reference_id', v_retry_ref,
      'mycover_request_id', NULL,
      'inspection_link', NULL,
      'claim_link', NULL
    );
  END IF;

  INSERT INTO public.order_insurance_policies (
    order_id,
    order_item_id,
    customer_id,
    merchant_id,
    mycover_policy_id,
    mycover_product_id,
    mycover_reference_id,
    coverage_amount,
    premium_amount,
    status,
    policy_type,
    provider_name,
    customer_name,
    customer_email,
    customer_phone,
    shipping_address,
    items_insured,
    inspection_status,
    source
  )
  VALUES (
    v_order.id,
    v_item.id,
    v_order.customer_id,
    v_order.merchant_id,
    NULL,
    p_mycover_product_id,
    p_reference_id,
    COALESCE(v_item.price, 0),
    v_premium,
    'processing',
    'gadget',
    v_provider,
    v_order.customer_name,
    v_order.customer_email,
    v_order.customer_phone,
    v_order.shipping_address,
    COALESCE(p_items_insured, '{}'::jsonb),
    'pending',
    'customer_activation'
  )
  RETURNING id INTO v_policy_id;

  RETURN pg_catalog.jsonb_build_object(
    'already_exists', false,
    'policy_id', v_policy_id,
    'status', 'processing',
    'mycover_reference_id', p_reference_id,
    'mycover_request_id', NULL,
    'inspection_link', NULL,
    'claim_link', NULL
  );
EXCEPTION
  WHEN unique_violation THEN
    SELECT
      p.id,
      p.status,
      p.mycover_reference_id,
      p.mycover_request_id,
      p.inspection_link,
      p.claim_link
    INTO v_existing
    FROM public.order_insurance_policies p
    WHERE p.order_id = p_order_id
      AND p.order_item_id = p_order_item_id
      AND p.status NOT IN ('failed', 'cancelled')
    LIMIT 1;

    RETURN pg_catalog.jsonb_build_object(
      'already_exists', true,
      'policy_id', v_existing.id,
      'status', v_existing.status,
      'mycover_reference_id', v_existing.mycover_reference_id,
      'mycover_request_id', v_existing.mycover_request_id,
      'inspection_link', v_existing.inspection_link,
      'claim_link', v_existing.claim_link
    );
END;
$$;

REVOKE ALL ON FUNCTION "public"."claim_customer_insurance_activation"(
  "uuid", "uuid", "text", "text", "text", "jsonb"
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."claim_customer_insurance_activation"(
  "uuid", "uuid", "text", "text", "text", "jsonb"
) TO "authenticated";
