-- =============================================
-- REGRESSION TEST: Option B activation retry, legacy overload retirement,
-- and attempt-scoped Vault HMAC attestation on finalize_customer_insurance_activation.
--
-- USAGE:
--   psql $DATABASE_URL -v ON_ERROR_STOP=1 -f supabase/migrations/tests/assurance_activation_finalize_proof.sql
--
-- Runs completely inside a transaction and rolls back.
-- =============================================

BEGIN;

-- 1. Verify legacy unattested 13-arg finalize_customer_insurance_activation overload was retired
--    and insurance_activation_server_proof_valid is locked down from anon/authenticated.
DO $$
DECLARE
  v_legacy_count integer;
  v_hardened_count integer;
BEGIN
  SELECT count(*) INTO v_legacy_count
  FROM pg_proc p
  WHERE p.proname = 'finalize_customer_insurance_activation'
    AND p.pronamespace = 'public'::regnamespace
    AND p.pronargs = 13;
  ASSERT v_legacy_count = 0, 'legacy 13-arg finalize_customer_insurance_activation overload must not exist';

  SELECT count(*) INTO v_hardened_count
  FROM pg_proc p
  WHERE p.proname = 'finalize_customer_insurance_activation'
    AND p.pronamespace = 'public'::regnamespace
    AND p.pronargs = 15;
  ASSERT v_hardened_count = 1, 'hardened 15-arg finalize_customer_insurance_activation must exist';

  ASSERT NOT has_function_privilege(
    'authenticated',
    'public.insurance_activation_server_proof_valid(jsonb,uuid,text,text,text,text,text,text,text,numeric,timestamptz,timestamptz,text,text)',
    'EXECUTE'
  ), 'authenticated must not have EXECUTE on insurance_activation_server_proof_valid';
END;
$$;

-- 2. Seed synthetic fixtures + ensure a transaction-scoped vault `service_role_key` for HMAC testing.
DO $$
DECLARE
  v_secret text;
  v_user_id uuid := gen_random_uuid();
  v_merchant_id uuid := gen_random_uuid();
  v_customer_id uuid := gen_random_uuid();
  v_order_id uuid := gen_random_uuid();
  v_item_id uuid := gen_random_uuid();
  v_product_id uuid := gen_random_uuid();
  v_ref text := 'baci-act-' || v_order_id::text || '-' || v_item_id::text;
  v_claim_res jsonb;
  v_policy_id uuid;
  v_retry_claim jsonb;
  v_retry_ref text;
  v_issued_at text;
  v_canonical text;
  v_sig text;
  v_finalized boolean;
BEGIN
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'service_role_key'
  LIMIT 1;

  IF v_secret IS NULL THEN
    v_secret := encode(extensions.gen_random_bytes(32), 'hex');
    PERFORM vault.create_secret(v_secret, 'service_role_key');
  END IF;

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (v_user_id, 'assurance-test@example.com', 'x', now(), now(), now());

  INSERT INTO public.merchants (id, user_id, business_name, slug, email)
  VALUES (v_merchant_id, v_user_id, 'Ogabassey Test', 'ogabassey-test-' || substr(v_merchant_id::text, 1, 8), 'store@example.com');

  INSERT INTO public.customers (id, merchant_id, user_id, email, first_name, last_name)
  VALUES (v_customer_id, v_merchant_id, v_user_id, 'assurance-test@example.com', 'Ada', 'Okafor');

  INSERT INTO public.orders (id, merchant_id, customer_id, customer_name, customer_email, payment_status, shipping_status, subtotal, total)
  VALUES (v_order_id, v_merchant_id, v_customer_id, 'Ada Okafor', 'assurance-test@example.com', 'paid', 'delivered', 500000, 500000);

  INSERT INTO public.order_items (id, order_id, product_id, name, price, quantity, has_assurance, assurance_fee)
  VALUES (v_item_id, v_order_id, v_product_id, 'iPhone 16 Pro', 500000, 1, true, 25000);

  PERFORM set_config('request.jwt.claim.sub', v_user_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Preflight proof check rejects unsigned payloads and accepts signed preflight proof
  v_issued_at := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  ASSERT public.verify_insurance_activation_proof_ready(v_ref, NULL) = false,
    'unsigned preflight proof must return false';
  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || '00000000-0000-0000-0000-000000000000'
    || E'\n' || 'preflight'
    || E'\n' || v_ref
    || E'\n\n\n\n\n\n\n\n\n\n'
    || E'\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  ASSERT public.verify_insurance_activation_proof_ready(
    v_ref,
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
  ) = true, 'valid signed preflight proof must return true';

  v_claim_res := public.claim_customer_insurance_activation(
    v_order_id,
    v_item_id,
    v_ref,
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
    'Sovereign Trust Insurance Plc',
    '{"product_name":"iPhone 16 Pro"}'::jsonb
  );
  v_policy_id := (v_claim_res->>'policy_id')::uuid;
  ASSERT (v_claim_res->>'already_exists')::boolean = false, 'initial claim should create processing row';

  -- Reject unattested call (forbidden_unattested_finalization / 42501)
  BEGIN
    PERFORM public.finalize_customer_insurance_activation(
      v_policy_id, 'active', v_ref, 'req_1', 'mc_pol_1', 'MCA-1', NULL, NULL,
      25000, '2026-12-07T00:00:00Z'::timestamptz, '2027-12-07T00:00:00Z'::timestamptz,
      NULL, NULL, NULL, NULL
    );
    ASSERT false, 'expected forbidden_unattested_finalization for unsigned proof';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  -- Attested `failed` transition on initial attempt
  v_issued_at := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_policy_id::text
    || E'\n' || 'failed'
    || E'\n' || v_ref
    || E'\n\n\n\n\n\n\n\n\n\n' || 'Provider rejected initial attempt'
    || E'\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_finalized := public.finalize_customer_insurance_activation(
    v_policy_id, 'failed', v_ref, NULL, NULL, NULL, NULL, NULL,
    NULL, NULL, NULL, NULL, NULL, 'Provider rejected initial attempt',
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
  );
  ASSERT v_finalized = true, 'signed failed transition should succeed';

  -- Retry claim reuses the failed row with a distinct -r reference
  v_retry_claim := public.claim_customer_insurance_activation(
    v_order_id,
    v_item_id,
    v_ref,
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
    'Sovereign Trust Insurance Plc',
    '{"product_name":"iPhone 16 Pro"}'::jsonb
  );
  v_retry_ref := v_retry_claim->>'mycover_reference_id';
  ASSERT (v_retry_claim->>'policy_id')::uuid = v_policy_id, 'retry must reuse failed row id';
  ASSERT v_retry_ref <> v_ref AND v_retry_ref LIKE v_ref || '-r%', 'retry must allocate a distinct reference id';

  -- Stale reference from earlier attempt must not update the active retry
  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_policy_id::text
    || E'\n' || 'failed'
    || E'\n' || v_ref
    || E'\n\n\n\n\n\n\n\n\n\n' || 'Delayed stale poll'
    || E'\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_finalized := public.finalize_customer_insurance_activation(
    v_policy_id, 'failed', v_ref, NULL, NULL, NULL, NULL, NULL,
    NULL, NULL, NULL, NULL, NULL, 'Delayed stale poll',
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
  );
  ASSERT v_finalized = false, 'stale attempt reference must return false without mutating retry';

  -- Attested active call missing provider ids raises 22023
  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_policy_id::text
    || E'\n' || 'active'
    || E'\n' || v_retry_ref
    || E'\n\n\n\n\n\n\n\n\n\n'
    || E'\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  BEGIN
    PERFORM public.finalize_customer_insurance_activation(
      v_policy_id, 'active', v_retry_ref, NULL, NULL, NULL, NULL, NULL,
      NULL, NULL, NULL, NULL, NULL, NULL,
      jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
    );
    ASSERT false, 'expected provider_confirmation_required';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  -- Attested active call with matching retry reference & provider id succeeds
  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_policy_id::text
    || E'\n' || 'active'
    || E'\n' || v_retry_ref
    || E'\n' || 'req_retry_1'
    || E'\n' || 'mc_pol_retry_1'
    || E'\n' || 'MCA-RETRY-1'
    || E'\n\n\n' || '25000.00'
    || E'\n\n\n\n\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_finalized := public.finalize_customer_insurance_activation(
    v_policy_id, 'active', v_retry_ref, 'req_retry_1', 'mc_pol_retry_1', 'MCA-RETRY-1',
    NULL, NULL, 25000, NULL, NULL, NULL, NULL, NULL,
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
  );
  ASSERT v_finalized = true, 'matching retry attempt with valid Vault HMAC proof should finalize active';
END;
$$;

ROLLBACK;
