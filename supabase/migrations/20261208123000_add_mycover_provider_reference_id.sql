-- Store MyCover's provider-generated `reference_id` separately from our local
-- attempt/idempotency reference (`mycover_reference_id`) so asynchronous
-- purchase webhooks carrying either reference reconcile reliably.

ALTER TABLE "public"."order_insurance_policies"
  ADD COLUMN IF NOT EXISTS "mycover_provider_reference_id" "text";

CREATE INDEX IF NOT EXISTS "idx_order_insurance_policies_provider_ref"
  ON "public"."order_insurance_policies" ("mycover_provider_reference_id")
  WHERE "mycover_provider_reference_id" IS NOT NULL;

-- Update claim RPC: do not reclaim rows that already received a provider
-- reference, and clear `mycover_provider_reference_id` when retrying a failed row.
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
  v_policy_type text;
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
  v_policy_type := CASE
    WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_items_insured->>'device_type', ''))) = 'laptop'
      OR pg_catalog.lower(pg_catalog.btrim(COALESCE(p_mycover_product_id, ''))) IN (
        '5776bfc5-a387-4980-8ca4-708c0f083314',
        '5886bfc5-a387-4980-8ca4-708c0f083325'
      )
    THEN 'laptop'
    ELSE 'gadget'
  END;

  SELECT
    p.id,
    p.order_item_id,
    p.source,
    p.status,
    p.mycover_reference_id,
    p.mycover_provider_reference_id,
    p.mycover_request_id,
    p.mycover_policy_id,
    p.inspection_link,
    p.claim_link,
    p.updated_at,
    p.created_at
  INTO v_existing
  FROM public.order_insurance_policies p
  WHERE p.order_id = p_order_id
    AND (p.order_item_id = p_order_item_id OR p.order_item_id IS NULL)
    AND p.status NOT IN ('failed', 'cancelled')
  ORDER BY (p.order_item_id IS NOT NULL) DESC, p.created_at DESC NULLS LAST, p.id DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.order_item_id = p_order_item_id
       AND v_existing.source = 'customer_activation'
       AND v_existing.status = 'processing'
       AND NULLIF(pg_catalog.btrim(COALESCE(v_existing.mycover_request_id, '')), '') IS NULL
       AND NULLIF(pg_catalog.btrim(COALESCE(v_existing.mycover_provider_reference_id, '')), '') IS NULL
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
        policy_type = v_policy_type,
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
        'mycover_policy_id', NULL,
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
      'mycover_policy_id', v_existing.mycover_policy_id,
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
      mycover_provider_reference_id = NULL,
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
      policy_type = v_policy_type,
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
      'mycover_policy_id', NULL,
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
    v_policy_type,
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
    'mycover_policy_id', NULL,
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
      p.mycover_policy_id,
      p.inspection_link,
      p.claim_link
    INTO v_existing
    FROM public.order_insurance_policies p
    WHERE p.order_id = p_order_id
      AND (p.order_item_id = p_order_item_id OR p.order_item_id IS NULL)
      AND p.status NOT IN ('failed', 'cancelled')
    ORDER BY (p.order_item_id IS NOT NULL) DESC, p.created_at DESC NULLS LAST, p.id DESC
    LIMIT 1;

    RETURN pg_catalog.jsonb_build_object(
      'already_exists', true,
      'policy_id', v_existing.id,
      'status', v_existing.status,
      'mycover_reference_id', v_existing.mycover_reference_id,
      'mycover_request_id', v_existing.mycover_request_id,
      'mycover_policy_id', v_existing.mycover_policy_id,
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

-- Drop the previous 14-arg proof validator & 15-arg finalizer before creating the
-- extended versions that attest `p_mycover_provider_reference_id`.
DROP FUNCTION IF EXISTS "public"."finalize_customer_insurance_activation"(
  "uuid", "text", "text", "text", "text", "text", "text", "text", numeric, timestamp with time zone, timestamp with time zone, "text", "jsonb", "text", "jsonb"
);

DROP FUNCTION IF EXISTS "public"."insurance_activation_server_proof_valid"(
  "jsonb", "uuid", "text", "text", "text", "text", "text", "text", "text", numeric, timestamp with time zone, timestamp with time zone, "text", "text"
);

CREATE OR REPLACE FUNCTION "public"."insurance_activation_server_proof_valid"(
  "p_proof" "jsonb",
  "p_policy_id" "uuid",
  "p_status" "text",
  "p_reference_id" "text",
  "p_mycover_request_id" "text" DEFAULT NULL,
  "p_mycover_policy_id" "text" DEFAULT NULL,
  "p_mycover_policy_number" "text" DEFAULT NULL,
  "p_mycover_purchase_id" "text" DEFAULT NULL,
  "p_mycover_customer_id" "text" DEFAULT NULL,
  "p_premium_amount" numeric DEFAULT NULL,
  "p_policy_start_date" timestamp with time zone DEFAULT NULL,
  "p_policy_expiry_date" timestamp with time zone DEFAULT NULL,
  "p_certificate_url" "text" DEFAULT NULL,
  "p_failure_reason" "text" DEFAULT NULL,
  "p_mycover_provider_reference_id" "text" DEFAULT NULL
)
RETURNS boolean
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_version text := COALESCE(p_proof->>'version', '');
  v_issued_at text := COALESCE(p_proof->>'issued_at', '');
  v_signature text := COALESCE(p_proof->>'signature', '');
  v_issued_at_ts timestamptz;
  v_secret text;
  v_start_text text;
  v_expiry_text text;
  v_premium_text text;
  v_canonical text;
  v_expected_signature text;
BEGIN
  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
      INTO v_secret
      USING 'service_role_key';
  END IF;

  IF p_proof IS NULL
     OR v_version <> 'insurance-activation-finalize:v1'
     OR v_signature !~ '^[0-9a-f]{64}$'
     OR v_issued_at = ''
     OR COALESCE(pg_catalog.btrim(p_reference_id), '') = ''
     OR v_secret IS NULL THEN
    RETURN false;
  END IF;

  BEGIN
    v_issued_at_ts := v_issued_at::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN false;
  END;

  IF v_issued_at_ts < pg_catalog.now() - INTERVAL '5 minutes'
     OR v_issued_at_ts > pg_catalog.now() + INTERVAL '30 seconds' THEN
    RETURN false;
  END IF;

  v_start_text := COALESCE(
    pg_catalog.to_char(p_policy_start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    ''
  );
  v_expiry_text := COALESCE(
    pg_catalog.to_char(p_policy_expiry_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    ''
  );
  v_premium_text := CASE
    WHEN NULLIF(p_premium_amount, 0) IS NULL THEN ''
    ELSE pg_catalog.btrim(pg_catalog.to_char(NULLIF(p_premium_amount, 0), 'FM999999999999990.00'))
  END;

  v_canonical := v_version
    || E'\n' || COALESCE(p_policy_id::text, '')
    || E'\n' || COALESCE(p_status, '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_reference_id), '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_mycover_request_id), '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_mycover_policy_id), '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_mycover_policy_number), '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_mycover_purchase_id), '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_mycover_customer_id), '')
    || E'\n' || v_premium_text
    || E'\n' || v_start_text
    || E'\n' || v_expiry_text
    || E'\n' || COALESCE(pg_catalog.btrim(p_certificate_url), '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_failure_reason), '')
    || E'\n' || COALESCE(pg_catalog.btrim(p_mycover_provider_reference_id), '')
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION "public"."insurance_activation_server_proof_valid"(
  "jsonb", "uuid", "text", "text", "text", "text", "text", "text", "text", numeric, timestamp with time zone, timestamp with time zone, "text", "text", "text"
) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION "public"."finalize_customer_insurance_activation"(
  "p_policy_id" "uuid",
  "p_status" "text",
  "p_reference_id" "text" DEFAULT NULL,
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
  "p_failure_reason" "text" DEFAULT NULL,
  "p_server_proof" "jsonb" DEFAULT NULL,
  "p_mycover_provider_reference_id" "text" DEFAULT NULL
)
RETURNS boolean
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = ''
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

  IF NULLIF(pg_catalog.btrim(COALESCE(p_reference_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'activation_reference_required' USING ERRCODE = '22023';
  END IF;

  IF NOT public.insurance_activation_server_proof_valid(
    p_server_proof,
    p_policy_id,
    p_status,
    p_reference_id,
    p_mycover_request_id,
    p_mycover_policy_id,
    p_mycover_policy_number,
    p_mycover_purchase_id,
    p_mycover_customer_id,
    p_premium_amount,
    p_policy_start_date,
    p_policy_expiry_date,
    p_certificate_url,
    p_failure_reason,
    p_mycover_provider_reference_id
  ) THEN
    RAISE EXCEPTION 'forbidden_unattested_finalization' USING ERRCODE = '42501';
  END IF;

  IF p_status = 'active'
     AND NULLIF(pg_catalog.btrim(COALESCE(p_mycover_policy_id, '')), '') IS NULL
     AND NULLIF(pg_catalog.btrim(COALESCE(p_mycover_request_id, '')), '') IS NULL
     AND NULLIF(pg_catalog.btrim(COALESCE(p_mycover_provider_reference_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'provider_confirmation_required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.order_insurance_policies p
  SET
    status = p_status,
    mycover_request_id = COALESCE(NULLIF(pg_catalog.btrim(p_mycover_request_id), ''), p.mycover_request_id),
    mycover_provider_reference_id = COALESCE(NULLIF(pg_catalog.btrim(p_mycover_provider_reference_id), ''), p.mycover_provider_reference_id),
    mycover_policy_id = COALESCE(NULLIF(pg_catalog.btrim(p_mycover_policy_id), ''), p.mycover_policy_id),
    mycover_policy_number = COALESCE(NULLIF(pg_catalog.btrim(p_mycover_policy_number), ''), p.mycover_policy_number),
    mycover_purchase_id = COALESCE(NULLIF(pg_catalog.btrim(p_mycover_purchase_id), ''), p.mycover_purchase_id),
    mycover_customer_id = COALESCE(NULLIF(pg_catalog.btrim(p_mycover_customer_id), ''), p.mycover_customer_id),
    premium_amount = COALESCE(NULLIF(p_premium_amount, 0), p.premium_amount),
    policy_start_date = COALESCE(p_policy_start_date, p.policy_start_date),
    policy_expiry_date = COALESCE(p_policy_expiry_date, p.policy_expiry_date),
    certificate_url = COALESCE(NULLIF(pg_catalog.btrim(p_certificate_url), ''), p.certificate_url),
    items_insured = CASE
      WHEN p_items_insured IS NOT NULL THEN COALESCE(p.items_insured, '{}'::jsonb) || p_items_insured
      ELSE p.items_insured
    END,
    activation_failure_reason = CASE
      WHEN p_status = 'active' THEN NULL
      ELSE COALESCE(p_failure_reason, p.activation_failure_reason)
    END,
    updated_at = pg_catalog.now()
  FROM public.customers c
  WHERE p.id = p_policy_id
    AND p.customer_id = c.id
    AND c.user_id = v_user_id
    AND p.source = 'customer_activation'
    AND (
      p.status = 'processing'
      OR (
        p.status = 'active'
        AND p_status = 'active'
        AND (
          p.mycover_policy_id IS NULL
          OR NULLIF(pg_catalog.btrim(p_mycover_policy_id), '') IS NULL
          OR p.mycover_policy_id = pg_catalog.btrim(p_mycover_policy_id)
        )
      )
    )
    AND p.mycover_reference_id = pg_catalog.btrim(p_reference_id)
  RETURNING p.id INTO v_updated_id;

  RETURN v_updated_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION "public"."finalize_customer_insurance_activation"(
  "uuid", "text", "text", "text", "text", "text", "text", "text", numeric, timestamp with time zone, timestamp with time zone, "text", "jsonb", "text", "jsonb", "text"
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."finalize_customer_insurance_activation"(
  "uuid", "text", "text", "text", "text", "text", "text", "text", numeric, timestamp with time zone, timestamp with time zone, "text", "jsonb", "text", "jsonb", "text"
) TO "authenticated";
