-- Option B (post-delivery customer-initiated Ogabassey Assurance activation)
-- and legacy MyCover policy linking.

-- 1. Relax legacy 1-per-order & non-null constraints so:
--    - Option B can create a `processing` row before MyCover returns policy_id
--    - Multi-item orders can hold one policy per assured order item
--    - Imported pre-app / walk-in MyCover policies can link by customer_id without an order_id
ALTER TABLE "public"."order_insurance_policies"
  DROP CONSTRAINT IF EXISTS "order_insurance_policies_order_id_key";

ALTER TABLE "public"."order_insurance_policies"
  ALTER COLUMN "order_id" DROP NOT NULL,
  ALTER COLUMN "mycover_policy_id" DROP NOT NULL;

ALTER TABLE "public"."order_insurance_policies"
  ADD COLUMN IF NOT EXISTS "customer_id" "uuid" REFERENCES "public"."customers"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "order_item_id" "uuid" REFERENCES "public"."order_items"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "mycover_request_id" "text",
  ADD COLUMN IF NOT EXISTS "mycover_reference_id" "text",
  ADD COLUMN IF NOT EXISTS "activation_failure_reason" "text",
  ADD COLUMN IF NOT EXISTS "source" "text" NOT NULL DEFAULT 'checkout',
  ADD COLUMN IF NOT EXISTS "legacy_linked_notified_at" timestamp with time zone;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "pg_constraint"
    WHERE "conname" = 'order_insurance_policies_source_check'
      AND "conrelid" = 'public.order_insurance_policies'::regclass
  ) THEN
    ALTER TABLE "public"."order_insurance_policies"
      ADD CONSTRAINT "order_insurance_policies_source_check"
      CHECK (
        "source" IN (
          'checkout',
          'customer_activation',
          'merchant_confirm',
          'mycover_import'
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_order_insurance_policies_customer_id"
  ON "public"."order_insurance_policies" USING "btree" ("customer_id");

CREATE INDEX IF NOT EXISTS "idx_order_insurance_policies_order_item_id"
  ON "public"."order_insurance_policies" USING "btree" ("order_item_id");

CREATE INDEX IF NOT EXISTS "idx_order_insurance_policies_merchant_email"
  ON "public"."order_insurance_policies" USING "btree" ("merchant_id", lower("customer_email"));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_order_insurance_policies_active_order_item"
  ON "public"."order_insurance_policies" ("order_id", "order_item_id")
  WHERE ("order_id" IS NOT NULL AND "order_item_id" IS NOT NULL AND "status" NOT IN ('failed', 'cancelled'));

CREATE UNIQUE INDEX IF NOT EXISTS "uq_order_insurance_policies_mycover_request_id"
  ON "public"."order_insurance_policies" ("mycover_request_id")
  WHERE ("mycover_request_id" IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_order_insurance_policies_mycover_reference_id"
  ON "public"."order_insurance_policies" ("mycover_reference_id")
  WHERE ("mycover_reference_id" IS NOT NULL);

-- 2. Track one-time delivery activation nudges on orders that have not yet been
--    activated at MyCover (Option B).
ALTER TABLE "public"."orders"
  ADD COLUMN IF NOT EXISTS "assurance_activation_reminder_sent_at" timestamp with time zone;

-- 3. Update RLS on order_insurance_policies for direct customer_id ownership
--    (supports legacy imported policies with NULL order_id) and staff access.
DROP POLICY IF EXISTS "Customers can view own order insurance policies" ON "public"."order_insurance_policies";

CREATE POLICY "Customers can view own order insurance policies"
  ON "public"."order_insurance_policies"
  FOR SELECT
  TO "authenticated"
  USING (
    "customer_id" IN (
      SELECT "c"."id"
      FROM "public"."customers" "c"
      WHERE "c"."user_id" = (SELECT "auth"."uid"())
    )
    OR EXISTS (
      SELECT 1
      FROM "public"."orders" "o"
      JOIN "public"."customers" "c" ON "c"."id" = "o"."customer_id"
      WHERE "o"."id" = "order_insurance_policies"."order_id"
        AND "c"."user_id" = (SELECT "auth"."uid"())
    )
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "pg_policies"
    WHERE "schemaname" = 'public'
      AND "tablename" = 'order_insurance_policies'
      AND "policyname" = 'Merchants and staff can manage their order insurance policies'
  ) THEN
    CREATE POLICY "Merchants and staff can manage their order insurance policies"
      ON "public"."order_insurance_policies"
      FOR ALL
      TO "authenticated"
      USING (
        (SELECT "public"."has_merchant_access"("merchant_id"))
      )
      WITH CHECK (
        "merchant_id" IN (
          SELECT "m"."id"
          FROM "public"."merchants" "m"
          WHERE "m"."user_id" = (SELECT "auth"."uid"())
        )
        OR "public"."check_staff_permission"(
          (SELECT "auth"."uid"()),
          "merchant_id",
          'orders'::"text",
          'edit'::"text"
        )
      );
  END IF;
END $$;

-- 4. Customer Option B activation claim RPC (idempotent, race-safe, RLS-enforced via auth.uid()).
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
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_order RECORD;
  v_item RECORD;
  v_existing RECORD;
  v_policy_id uuid;
  v_premium numeric(12,2);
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

  IF lower(coalesce(v_order.payment_status, '')) <> 'paid' THEN
    RAISE EXCEPTION 'order_not_paid';
  END IF;

  IF lower(coalesce(v_order.shipping_status, '')) NOT IN ('delivered', 'completed') THEN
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

  IF FOUND THEN
    RETURN jsonb_build_object(
      'already_exists', true,
      'policy_id', v_existing.id,
      'status', v_existing.status,
      'mycover_reference_id', v_existing.mycover_reference_id,
      'mycover_request_id', v_existing.mycover_request_id,
      'inspection_link', v_existing.inspection_link,
      'claim_link', v_existing.claim_link
    );
  END IF;

  v_premium := COALESCE(
    NULLIF(v_item.assurance_fee, 0),
    round(COALESCE(v_item.price, 0) * 0.05, 2)
  );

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
    COALESCE(NULLIF(trim(p_provider_name), ''), 'Sovereign Trust Insurance Plc'),
    v_order.customer_name,
    v_order.customer_email,
    v_order.customer_phone,
    v_order.shipping_address,
    COALESCE(p_items_insured, '{}'::jsonb),
    'pending',
    'customer_activation'
  )
  RETURNING id INTO v_policy_id;

  RETURN jsonb_build_object(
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

    RETURN jsonb_build_object(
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

-- 5. Finalize Option B activation after MyCover /buy/initiate + short poll.
--    Uses COALESCE so webhook-delivered fields (policy_id, links) are never clobbered.
CREATE OR REPLACE FUNCTION "public"."finalize_customer_insurance_activation"(
  "p_policy_id" "uuid",
  "p_status" "text",
  "p_mycover_request_id" "text" DEFAULT NULL,
  "p_mycover_policy_id" "text" DEFAULT NULL,
  "p_mycover_policy_number" "text" DEFAULT NULL,
  "p_mycover_purchase_id" "text" DEFAULT NULL,
  "p_mycover_customer_id" "text" DEFAULT NULL,
  "p_premium_amount" numeric DEFAULT NULL,
  "p_policy_start_date" timestamp with time zone DEFAULT NULL,
  "p_policy_expiry_date" timestamp with time zone DEFAULT NULL,
  "p_certificate_url" "text" DEFAULT NULL,
  "p_items_insured" "jsonb" DEFAULT NULL,
  "p_failure_reason" "text" DEFAULT NULL
)
RETURNS boolean
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_updated_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  IF p_status NOT IN ('processing', 'active', 'failed') THEN
    RAISE EXCEPTION 'invalid_policy_status';
  END IF;

  UPDATE public.order_insurance_policies p
  SET
    status = CASE
      WHEN p.status = 'active' AND p_status IN ('processing', 'failed') THEN p.status
      ELSE p_status
    END,
    mycover_request_id = COALESCE(NULLIF(trim(p_mycover_request_id), ''), p.mycover_request_id),
    mycover_policy_id = COALESCE(NULLIF(trim(p_mycover_policy_id), ''), p.mycover_policy_id),
    mycover_policy_number = COALESCE(NULLIF(trim(p_mycover_policy_number), ''), p.mycover_policy_number),
    mycover_purchase_id = COALESCE(NULLIF(trim(p_mycover_purchase_id), ''), p.mycover_purchase_id),
    mycover_customer_id = COALESCE(NULLIF(trim(p_mycover_customer_id), ''), p.mycover_customer_id),
    premium_amount = COALESCE(NULLIF(p_premium_amount, 0), p.premium_amount),
    policy_start_date = COALESCE(p_policy_start_date, p.policy_start_date),
    policy_expiry_date = COALESCE(p_policy_expiry_date, p.policy_expiry_date),
    certificate_url = COALESCE(NULLIF(trim(p_certificate_url), ''), p.certificate_url),
    items_insured = CASE
      WHEN p_items_insured IS NOT NULL THEN COALESCE(p.items_insured, '{}'::jsonb) || p_items_insured
      ELSE p.items_insured
    END,
    activation_failure_reason = CASE
      WHEN p_status = 'active' OR p.status = 'active' THEN NULL
      ELSE COALESCE(p_failure_reason, p.activation_failure_reason)
    END,
    updated_at = NOW()
  FROM public.customers c
  WHERE p.id = p_policy_id
    AND p.customer_id = c.id
    AND c.user_id = v_user_id
  RETURNING p.id INTO v_updated_id;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION "public"."finalize_customer_insurance_activation"(
  "uuid", "text", "text", "text", "text", "text", "text", numeric, timestamp with time zone, timestamp with time zone, "text", "jsonb", "text"
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."finalize_customer_insurance_activation"(
  "uuid", "text", "text", "text", "text", "text", "text", numeric, timestamp with time zone, timestamp with time zone, "text", "jsonb", "text"
) TO "authenticated";

-- 6. Link imported legacy MyCover policies belonging to the signed-in user's verified email.
CREATE OR REPLACE FUNCTION "public"."link_customer_legacy_insurance_policies"(
  "p_merchant_id" "uuid" DEFAULT NULL
)
RETURNS integer
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_verified_email text;
  v_linked_count integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT lower(trim(u.email))
  INTO v_verified_email
  FROM auth.users u
  WHERE u.id = v_user_id
    AND u.email IS NOT NULL
    AND u.email_confirmed_at IS NOT NULL;

  IF v_verified_email IS NULL OR v_verified_email = '' THEN
    RETURN 0;
  END IF;

  UPDATE public.order_insurance_policies p
  SET
    customer_id = c.id,
    updated_at = NOW()
  FROM public.customers c
  WHERE c.user_id = v_user_id
    AND p.merchant_id = c.merchant_id
    AND (p_merchant_id IS NULL OR p.merchant_id = p_merchant_id)
    AND p.customer_id IS NULL
    AND p.customer_email IS NOT NULL
    AND lower(trim(p.customer_email)) = v_verified_email;

  GET DIAGNOSTICS v_linked_count = ROW_COUNT;
  RETURN v_linked_count;
END;
$$;

REVOKE ALL ON FUNCTION "public"."link_customer_legacy_insurance_policies"("uuid") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."link_customer_legacy_insurance_policies"("uuid") TO "authenticated";

-- 7. Backfill default-ON cart opt-in for merchants that already enabled Assurance.
UPDATE "public"."merchant_feature_settings"
SET "shipping_insurance_opt_in_default" = true
WHERE "shipping_insurance_enabled" = true
  AND COALESCE("shipping_insurance_opt_in_default", false) = false;
