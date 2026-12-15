-- Harden direct authenticated writes on order_insurance_policies so neither
-- merchant owners nor orders:edit staff can delete policies, forge
-- customer_activation rows, clear issued mycover_policy_id/number values, or
-- flip issued/active/processing customer_activation rows back to failed so
-- claim_customer_insurance_activation could issue duplicate policies.
-- Also migrate insurance_activation_server_proof_valid to the dedicated Vault
-- secret `insurance_activation_finalize_hmac_secret` so service_role_key is no
-- longer overloaded for Option B activation proof verification.

DROP POLICY IF EXISTS "Merchant owners and order-edit staff can delete order insurance policies"
  ON "public"."order_insurance_policies";

DROP POLICY IF EXISTS "Merchant owners and order-edit staff can insert order insurance policies"
  ON "public"."order_insurance_policies";
CREATE POLICY "Merchant owners and order-edit staff can insert order insurance policies"
  ON "public"."order_insurance_policies"
  FOR INSERT
  TO "authenticated"
  WITH CHECK (
    (
      "public"."check_staff_permission"(
        (SELECT "auth"."uid"()),
        "merchant_id",
        'orders'::"text",
        'edit'::"text"
      )
    )
    AND "source" IN ('merchant_confirm', 'mycover_import')
  );

CREATE OR REPLACE FUNCTION "public"."guard_order_insurance_policy_authenticated_writes"()
RETURNS trigger
LANGUAGE "plpgsql"
SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Direct deletion of insurance policies is not permitted'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT (
      (
        NEW.source = 'merchant_confirm'
        AND NEW.status IN ('processing', 'active')
      )
      OR (
        NEW.source = 'mycover_import'
        AND NEW.status IN ('active', 'expired')
        AND NULLIF(pg_catalog.btrim(COALESCE(NEW.mycover_policy_id, '')), '') IS NOT NULL
      )
    ) THEN
      RAISE EXCEPTION 'Direct authenticated insert is only permitted for valid merchant_confirm or mycover_import policies'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.order_item_id IS DISTINCT FROM OLD.order_item_id
     OR NEW.source IS DISTINCT FROM OLD.source THEN
    RAISE EXCEPTION 'Immutable insurance policy ownership columns cannot be modified directly'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.customer_id IS NOT NULL AND NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
    RAISE EXCEPTION 'Existing insurance policy customer_id cannot be reassigned directly'
      USING ERRCODE = '42501';
  END IF;

  IF (OLD.mycover_policy_id IS NOT NULL AND NEW.mycover_policy_id IS DISTINCT FROM OLD.mycover_policy_id)
     OR (OLD.mycover_policy_number IS NOT NULL AND NEW.mycover_policy_number IS DISTINCT FROM OLD.mycover_policy_number) THEN
    RAISE EXCEPTION 'Issued MyCover policy identifiers cannot be cleared or modified directly'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'Direct cancellation of insurance policies is not permitted'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'cancelled' AND NEW.status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'Cancelled insurance policies cannot transition to another status'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'expired' AND NEW.status IS DISTINCT FROM 'expired' THEN
    RAISE EXCEPTION 'Expired insurance policies cannot transition to another status'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'active' AND NEW.status NOT IN ('active', 'expired') THEN
    RAISE EXCEPTION 'Active insurance policies cannot regress or cancel directly'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'Direct failure transition on insurance policy is not permitted'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.status = 'processing' AND (
    (OLD.mycover_reference_id IS NOT NULL AND NEW.mycover_reference_id IS DISTINCT FROM OLD.mycover_reference_id)
    OR (OLD.mycover_request_id IS NOT NULL AND NEW.mycover_request_id IS DISTINCT FROM OLD.mycover_request_id)
    OR (OLD.mycover_provider_reference_id IS NOT NULL AND NEW.mycover_provider_reference_id IS DISTINCT FROM OLD.mycover_provider_reference_id)
    OR (OLD.mycover_purchase_id IS NOT NULL AND NEW.mycover_purchase_id IS DISTINCT FROM OLD.mycover_purchase_id)
  ) THEN
    RAISE EXCEPTION 'Initiated MyCover provider references cannot be cleared or modified directly'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.mycover_policy_id IS NOT NULL AND NEW.status IN ('pending', 'processing', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'Policies with an issued mycover_policy_id cannot regress or cancel directly'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.source = 'customer_activation' THEN
    IF (OLD.mycover_reference_id IS NOT NULL AND NEW.mycover_reference_id IS DISTINCT FROM OLD.mycover_reference_id)
       OR (OLD.mycover_provider_reference_id IS NOT NULL AND NEW.mycover_provider_reference_id IS DISTINCT FROM OLD.mycover_provider_reference_id)
       OR (OLD.mycover_request_id IS NOT NULL AND NEW.mycover_request_id IS DISTINCT FROM OLD.mycover_request_id)
       OR (OLD.mycover_purchase_id IS NOT NULL AND NEW.mycover_purchase_id IS DISTINCT FROM OLD.mycover_purchase_id) THEN
      RAISE EXCEPTION 'Customer activation provider references cannot be modified directly'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NOT (
        (OLD.status = 'processing' AND NEW.status IN ('active', 'expired') AND NULLIF(pg_catalog.btrim(COALESCE(NEW.mycover_policy_id, '')), '') IS NOT NULL)
        OR (OLD.status = 'active' AND NEW.status = 'expired')
      ) THEN
        RAISE EXCEPTION 'Customer activation policy status transitions must go through attested activation RPCs'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "guard_order_insurance_policy_authenticated_writes_trigger"
  ON "public"."order_insurance_policies";
CREATE TRIGGER "guard_order_insurance_policy_authenticated_writes_trigger"
  BEFORE INSERT OR UPDATE OR DELETE
  ON "public"."order_insurance_policies"
  FOR EACH ROW
  EXECUTE FUNCTION "public"."guard_order_insurance_policy_authenticated_writes"();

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
      USING 'insurance_activation_finalize_hmac_secret';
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

CREATE OR REPLACE FUNCTION "public"."fail_merchant_insurance_claim"(
  "p_merchant_id" "uuid",
  "p_order_id" "uuid",
  "p_reference_id" "text",
  "p_failure_reason" "text" DEFAULT NULL,
  "p_server_proof" "jsonb" DEFAULT NULL
)
RETURNS boolean
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trimmed_ref text := pg_catalog.btrim(COALESCE(p_reference_id, ''));
  v_policy_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.check_staff_permission(v_uid, p_merchant_id, 'orders'::text, 'edit'::text) THEN
    RAISE EXCEPTION 'forbidden'
      USING ERRCODE = '42501';
  END IF;

  IF v_trimmed_ref = '' THEN
    RETURN false;
  END IF;

  IF NOT public.insurance_activation_server_proof_valid(
    p_proof => p_server_proof,
    p_policy_id => p_order_id,
    p_status => 'merchant_failed',
    p_reference_id => v_trimmed_ref,
    p_failure_reason => p_failure_reason
  ) THEN
    RAISE EXCEPTION 'forbidden_unattested_merchant_failure'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.id
  INTO v_policy_id
  FROM public.order_insurance_policies p
  WHERE p.merchant_id = p_merchant_id
    AND p.order_id = p_order_id
    AND p.mycover_reference_id = v_trimmed_ref
    AND p.source = 'merchant_confirm'
    AND p.status = 'processing'
    AND p.mycover_policy_id IS NULL
  FOR UPDATE;

  IF v_policy_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.order_insurance_policies
  SET
    status = 'failed',
    activation_failure_reason = NULLIF(pg_catalog.btrim(COALESCE(p_failure_reason, '')), ''),
    updated_at = pg_catalog.now()
  WHERE id = v_policy_id
    AND status = 'processing'
    AND mycover_policy_id IS NULL;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION "public"."fail_merchant_insurance_claim"(
  "uuid", "uuid", "text", "text", "jsonb"
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION "public"."fail_merchant_insurance_claim"(
  "uuid", "uuid", "text", "text", "jsonb"
) TO authenticated;
