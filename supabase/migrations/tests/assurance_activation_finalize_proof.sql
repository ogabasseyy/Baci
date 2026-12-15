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
    AND p.pronargs IN (13, 15);
  ASSERT v_legacy_count = 0, 'legacy 13-arg/15-arg finalize_customer_insurance_activation overload must not exist';

  SELECT count(*) INTO v_hardened_count
  FROM pg_proc p
  WHERE p.proname = 'finalize_customer_insurance_activation'
    AND p.pronamespace = 'public'::regnamespace
    AND p.pronargs = 16;
  ASSERT v_hardened_count = 1, 'hardened 16-arg finalize_customer_insurance_activation must exist';

  ASSERT NOT has_function_privilege(
    'authenticated',
    'public.insurance_activation_server_proof_valid(jsonb,uuid,text,text,text,text,text,text,text,numeric,timestamptz,timestamptz,text,text,text)',
    'EXECUTE'
  ), 'authenticated must not have EXECUTE on insurance_activation_server_proof_valid';
END;
$$;

-- 2. Seed synthetic fixtures + ensure a transaction-scoped vault `insurance_activation_finalize_hmac_secret` for HMAC testing.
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
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);

  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    v_secret := encode(extensions.gen_random_bytes(32), 'hex');
    CREATE SCHEMA IF NOT EXISTS vault;
    CREATE TABLE vault.decrypted_secrets (name text, decrypted_secret text);
    INSERT INTO vault.decrypted_secrets (name, decrypted_secret)
    VALUES ('insurance_activation_finalize_hmac_secret', v_secret);
  ELSE
    SELECT decrypted_secret INTO v_secret
    FROM vault.decrypted_secrets
    WHERE name = 'insurance_activation_finalize_hmac_secret'
    LIMIT 1;

    IF v_secret IS NULL THEN
      v_secret := encode(extensions.gen_random_bytes(32), 'hex');
      PERFORM vault.create_secret(v_secret, 'insurance_activation_finalize_hmac_secret');
    END IF;
  END IF;

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (v_user_id, 'assurance-test@example.com', 'x', now(), now(), now());

  INSERT INTO public.merchants (id, user_id, business_name, slug, email)
  VALUES (v_merchant_id, v_user_id, 'Ogabassey Test', 'ogabassey-test-' || substr(v_merchant_id::text, 1, 8), 'store@example.com');

  INSERT INTO public.customers (id, merchant_id, user_id, email, first_name, last_name)
  VALUES (v_customer_id, v_merchant_id, v_user_id, 'assurance-test@example.com', 'Ada', 'Okafor');

  INSERT INTO public.products (id, merchant_id, name, price, status)
  VALUES (v_product_id, v_merchant_id, 'iPhone 16 Pro', 500000, 'active');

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
    || E'\n\n\n\n\n\n\n\n\n\n\n'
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
    || E'\n\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_finalized := public.finalize_customer_insurance_activation(
    v_policy_id, 'failed', v_ref, NULL, NULL, NULL, NULL, NULL,
    NULL, NULL, NULL, NULL, NULL, 'Provider rejected initial attempt',
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig),
    NULL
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
    || E'\n\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_finalized := public.finalize_customer_insurance_activation(
    v_policy_id, 'failed', v_ref, NULL, NULL, NULL, NULL, NULL,
    NULL, NULL, NULL, NULL, NULL, 'Delayed stale poll',
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig),
    NULL
  );
  ASSERT v_finalized = false, 'stale attempt reference must return false without mutating retry';

  -- Attested active call missing provider ids raises 22023
  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_policy_id::text
    || E'\n' || 'active'
    || E'\n' || v_retry_ref
    || E'\n\n\n\n\n\n\n\n\n\n\n'
    || E'\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  BEGIN
    PERFORM public.finalize_customer_insurance_activation(
      v_policy_id, 'active', v_retry_ref, NULL, NULL, NULL, NULL, NULL,
      NULL, NULL, NULL, NULL, NULL, NULL,
      jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig),
      NULL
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
    || E'\n\n\n\n\n' || 'mc_prov_retry_1'
    || E'\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_finalized := public.finalize_customer_insurance_activation(
    v_policy_id, 'active', v_retry_ref, 'req_retry_1', 'mc_pol_retry_1', 'MCA-RETRY-1',
    NULL, NULL, 25000, NULL, NULL, NULL, NULL, NULL,
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig),
    'mc_prov_retry_1'
  );
  ASSERT v_finalized = true, 'matching retry attempt with valid Vault HMAC proof should finalize active';
END;
$$;

-- 3. Verify failed-row retry clears stale provider fields, stale unstarted
--    processing claims reclaim with the original reference, and staff RLS
--    separates orders:view (SELECT) from orders:edit (DELETE/write).
DO $$
DECLARE
  v_owner_id uuid := gen_random_uuid();
  v_staff_no_perm_id uuid := gen_random_uuid();
  v_staff_view_id uuid := gen_random_uuid();
  v_staff_edit_id uuid := gen_random_uuid();
  v_buyer_id uuid := gen_random_uuid();
  v_merchant_id uuid := gen_random_uuid();
  v_customer_id uuid := gen_random_uuid();
  v_order_id uuid := gen_random_uuid();
  v_product_retry_id uuid := gen_random_uuid();
  v_product_stale_id uuid := gen_random_uuid();
  v_item_retry_id uuid := gen_random_uuid();
  v_item_stale_id uuid := gen_random_uuid();
  v_retry_policy_id uuid := gen_random_uuid();
  v_stale_policy_id uuid := gen_random_uuid();
  v_retry_res jsonb;
  v_stale_res jsonb;
  v_cleared_check integer;
  v_visible_count integer;
  v_deleted_count integer;
BEGIN
  RESET ROLE;
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_owner_id, 'owner-rls@example.com', 'x', now(), now(), now()),
    (v_staff_no_perm_id, 'staff-none@example.com', 'x', now(), now(), now()),
    (v_staff_view_id, 'staff-view@example.com', 'x', now(), now(), now()),
    (v_staff_edit_id, 'staff-edit@example.com', 'x', now(), now(), now()),
    (v_buyer_id, 'buyer-rls@example.com', 'x', now(), now(), now());

  INSERT INTO public.merchants (id, user_id, business_name, slug, email)
  VALUES (v_merchant_id, v_owner_id, 'RLS Test Merchant', 'rls-test-' || substr(v_merchant_id::text, 1, 8), 'owner-rls@example.com');

  INSERT INTO public.staff_members (id, merchant_id, user_id, email, role, permissions, status)
  VALUES
    (gen_random_uuid(), v_merchant_id, v_staff_no_perm_id, 'staff-none@example.com', 'sales_rep', '{"orders":{"view":false,"edit":false}}'::jsonb, 'active'),
    (gen_random_uuid(), v_merchant_id, v_staff_view_id, 'staff-view@example.com', 'sales_rep', '{"orders":{"view":true,"edit":false}}'::jsonb, 'active'),
    (gen_random_uuid(), v_merchant_id, v_staff_edit_id, 'staff-edit@example.com', 'sales_rep', '{"orders":{"view":true,"edit":true}}'::jsonb, 'active');

  INSERT INTO public.customers (id, merchant_id, user_id, email, first_name, last_name)
  VALUES (v_customer_id, v_merchant_id, v_buyer_id, 'buyer-rls@example.com', 'Bola', 'Ade');

  INSERT INTO public.products (id, merchant_id, name, price, status)
  VALUES
    (v_product_retry_id, v_merchant_id, 'iPhone 16', 500000, 'active'),
    (v_product_stale_id, v_merchant_id, 'MacBook Air', 1200000, 'active');

  INSERT INTO public.orders (id, merchant_id, customer_id, customer_name, customer_email, payment_status, shipping_status, subtotal, total)
  VALUES (v_order_id, v_merchant_id, v_customer_id, 'Bola Ade', 'buyer-rls@example.com', 'paid', 'delivered', 500000, 500000);

  INSERT INTO public.order_items (id, order_id, product_id, name, price, quantity, has_assurance, assurance_fee)
  VALUES
    (v_item_retry_id, v_order_id, v_product_retry_id, 'iPhone 16', 500000, 1, true, 25000),
    (v_item_stale_id, v_order_id, v_product_stale_id, 'MacBook Air', 1200000, 1, true, 60000);

  -- Failed policy with stale provider/hosted columns
  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_policy_number, mycover_purchase_id, mycover_customer_id,
    mycover_product_id, mycover_reference_id, certificate_url, inspection_link, claim_link,
    policy_start_date, policy_expiry_date, coverage_amount, premium_amount, status,
    items_insured, source
  ) VALUES (
    v_retry_policy_id, v_order_id, v_item_retry_id, v_customer_id, v_merchant_id,
    'stale_pol_id', 'STALE-POL-1', 'stale_pur_1', 'stale_cust_1',
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'baci-act-' || v_order_id::text || '-' || v_item_retry_id::text,
    'https://mycover.ai/stale-cert.pdf', 'https://mycover.ai/stale-inspect', 'https://mycover.ai/stale-claim',
    now() - interval '1 day', now() + interval '364 days', 500000, 25000, 'failed',
    '{"product_name":"iPhone 16"}'::jsonb, 'customer_activation'
  );

  -- Stale unstarted processing policy (> 2 min old, no request/policy id)
  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source, created_at, updated_at
  ) VALUES (
    v_stale_policy_id, v_order_id, v_item_stale_id, v_customer_id, v_merchant_id,
    NULL, 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'baci-act-' || v_order_id::text || '-' || v_item_stale_id::text,
    1200000, 60000, 'processing', '{"product_name":"MacBook Air"}'::jsonb, 'customer_activation',
    now() - interval '5 minutes', now() - interval '5 minutes'
  );

  -- Test retry clearing + stale claim recovery as buyer
  PERFORM set_config('request.jwt.claim.sub', v_buyer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_retry_res := public.claim_customer_insurance_activation(
    v_order_id, v_item_retry_id, 'baci-act-' || v_order_id::text || '-' || v_item_retry_id::text,
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'Sovereign Trust Insurance Plc', '{"product_name":"iPhone 16"}'::jsonb
  );
  ASSERT (v_retry_res->>'already_exists')::boolean = false, 'failed row retry should return already_exists = false';

  v_stale_res := public.claim_customer_insurance_activation(
    v_order_id, v_item_stale_id, 'new-ignored-ref',
    '5776bfc5-a387-4980-8ca4-708c0f083314', 'Sovereign Trust Insurance Plc', '{"product_name":"MacBook Air","device_type":"Laptop"}'::jsonb
  );
  ASSERT (v_stale_res->>'already_exists')::boolean = false, 'stale unstarted processing row must reclaim cleanly';
  ASSERT (v_stale_res->>'mycover_reference_id') = ('baci-act-' || v_order_id::text || '-' || v_item_stale_id::text),
    'reclaimed processing row must preserve original idempotency reference';

  RESET ROLE;
  SELECT count(*) INTO v_cleared_check
  FROM public.order_insurance_policies p
  WHERE p.id = v_retry_policy_id
    AND p.status = 'processing'
    AND p.policy_type = 'gadget'
    AND p.mycover_policy_id IS NULL
    AND p.mycover_policy_number IS NULL
    AND p.mycover_purchase_id IS NULL
    AND p.mycover_customer_id IS NULL
    AND p.certificate_url IS NULL
    AND p.inspection_link IS NULL
    AND p.claim_link IS NULL
    AND p.policy_expiry_date IS NULL;
  ASSERT v_cleared_check = 1, 'failed-row retry must clear stale provider and hosted-link fields';

  SELECT count(*) INTO v_cleared_check
  FROM public.order_insurance_policies p
  WHERE p.id = v_stale_policy_id
    AND p.policy_type = 'laptop';
  ASSERT v_cleared_check = 1, 'laptop activation claim must persist policy_type = laptop';

  -- Staff without orders permission cannot SELECT or DELETE
  PERFORM set_config('request.jwt.claim.sub', v_staff_no_perm_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO v_visible_count FROM public.order_insurance_policies WHERE id = v_retry_policy_id;
  ASSERT v_visible_count = 0, 'staff without orders:view must not select order_insurance_policies';
  WITH del AS (DELETE FROM public.order_insurance_policies WHERE id = v_retry_policy_id RETURNING id)
  SELECT count(*) INTO v_deleted_count FROM del;
  ASSERT v_deleted_count = 0, 'staff without orders:edit must not delete order_insurance_policies';

  -- Staff with orders:view only can SELECT but still cannot DELETE
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_staff_view_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO v_visible_count FROM public.order_insurance_policies WHERE id = v_retry_policy_id;
  ASSERT v_visible_count = 1, 'staff with orders:view should select merchant policies';
  WITH del AS (DELETE FROM public.order_insurance_policies WHERE id = v_retry_policy_id RETURNING id)
  SELECT count(*) INTO v_deleted_count FROM del;
  ASSERT v_deleted_count = 0, 'staff with orders:view only must not delete policies';

  -- Staff with orders:edit cannot DELETE, cannot forge customer_activation rows,
  -- and cannot regress customer_activation status back to failed
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_staff_edit_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  WITH del AS (DELETE FROM public.order_insurance_policies WHERE id = v_retry_policy_id RETURNING id)
  SELECT count(*) INTO v_deleted_count FROM del;
  ASSERT v_deleted_count = 0, 'authenticated staff with orders:edit must not delete policies';

  BEGIN
    INSERT INTO public.order_insurance_policies (
      order_id, order_item_id, customer_id, merchant_id,
      mycover_policy_id, mycover_product_id, mycover_reference_id,
      coverage_amount, premium_amount, status, items_insured, source
    ) VALUES (
      v_order_id, gen_random_uuid(), v_customer_id, v_merchant_id,
      NULL, 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'forged-ref-1',
      500000, 25000, 'processing', '{}'::jsonb, 'customer_activation'
    );
    ASSERT false, 'expected 42501 when staff inserts source = customer_activation directly';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET status = 'failed'
    WHERE id = v_retry_policy_id;
    ASSERT false, 'expected 42501 when staff regresses customer_activation row to failed';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
END;
$$;

-- 4. Verify legacy order-level policies (order_item_id IS NULL) block duplicate
--    customer activation and are never reclaimed.
DO $$
DECLARE
  v_owner_id uuid := gen_random_uuid();
  v_buyer_id uuid := gen_random_uuid();
  v_merchant_id uuid := gen_random_uuid();
  v_customer_id uuid := gen_random_uuid();
  v_order_active_id uuid := gen_random_uuid();
  v_product_active_id uuid := gen_random_uuid();
  v_item_active_id uuid := gen_random_uuid();
  v_legacy_active_policy_id uuid := gen_random_uuid();
  v_order_proc_id uuid := gen_random_uuid();
  v_product_proc_id uuid := gen_random_uuid();
  v_item_proc_id uuid := gen_random_uuid();
  v_legacy_proc_policy_id uuid := gen_random_uuid();
  v_legacy_res jsonb;
  v_legacy_proc_res jsonb;
  v_row_count integer;
BEGIN
  RESET ROLE;
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_owner_id, 'owner-legacy@example.com', 'x', now(), now(), now()),
    (v_buyer_id, 'buyer-legacy@example.com', 'x', now(), now(), now());

  INSERT INTO public.merchants (id, user_id, business_name, slug, email)
  VALUES (v_merchant_id, v_owner_id, 'Legacy Guard Merchant', 'legacy-guard-' || substr(v_merchant_id::text, 1, 8), 'owner-legacy@example.com');

  INSERT INTO public.customers (id, merchant_id, user_id, email, first_name, last_name)
  VALUES (v_customer_id, v_merchant_id, v_buyer_id, 'buyer-legacy@example.com', 'Tolu', 'Ola');

  INSERT INTO public.products (id, merchant_id, name, price, status)
  VALUES
    (v_product_active_id, v_merchant_id, 'iPhone 16', 500000, 'active'),
    (v_product_proc_id, v_merchant_id, 'iPhone 16 Pro', 500000, 'active');

  INSERT INTO public.orders (id, merchant_id, customer_id, customer_name, customer_email, payment_status, shipping_status, subtotal, total)
  VALUES
    (v_order_active_id, v_merchant_id, v_customer_id, 'Tolu Ola', 'buyer-legacy@example.com', 'paid', 'delivered', 500000, 500000),
    (v_order_proc_id, v_merchant_id, v_customer_id, 'Tolu Ola', 'buyer-legacy@example.com', 'paid', 'delivered', 500000, 500000);

  INSERT INTO public.order_items (id, order_id, product_id, name, price, quantity, has_assurance, assurance_fee)
  VALUES
    (v_item_active_id, v_order_active_id, v_product_active_id, 'iPhone 16', 500000, 1, true, 25000),
    (v_item_proc_id, v_order_proc_id, v_product_proc_id, 'iPhone 16 Pro', 500000, 1, true, 25000);

  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_policy_number, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source
  ) VALUES (
    v_legacy_active_policy_id, v_order_active_id, NULL, v_customer_id, v_merchant_id,
    'legacy_pol_guard_1', 'MCA-LEGACY-1', 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'baci-legacy-1',
    500000, 25000, 'active', jsonb_build_object('item_id', v_item_active_id::text, 'product_name', 'iPhone 16'), 'checkout'
  );

  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source, created_at, updated_at
  ) VALUES (
    v_legacy_proc_policy_id, v_order_proc_id, NULL, v_customer_id, v_merchant_id,
    NULL, 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'baci-legacy-proc-1',
    500000, 25000, 'processing', jsonb_build_object('item_id', v_item_proc_id::text, 'product_name', 'iPhone 16 Pro'), 'checkout',
    now() - interval '10 minutes', now() - interval '10 minutes'
  );

  PERFORM set_config('request.jwt.claim.sub', v_buyer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_legacy_res := public.claim_customer_insurance_activation(
    v_order_active_id, v_item_active_id, 'baci-act-' || v_order_active_id::text || '-' || v_item_active_id::text,
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'Sovereign Trust Insurance Plc', '{"product_name":"iPhone 16"}'::jsonb
  );
  ASSERT (v_legacy_res->>'already_exists')::boolean = true, 'legacy active order-level policy must block duplicate activation';
  ASSERT (v_legacy_res->>'policy_id')::uuid = v_legacy_active_policy_id, 'legacy active policy id must be returned';

  v_legacy_proc_res := public.claim_customer_insurance_activation(
    v_order_proc_id, v_item_proc_id, 'baci-act-' || v_order_proc_id::text || '-' || v_item_proc_id::text,
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'Sovereign Trust Insurance Plc', '{"product_name":"iPhone 16 Pro"}'::jsonb
  );
  ASSERT (v_legacy_proc_res->>'already_exists')::boolean = true, 'legacy order-level processing policy must never be reclaimed';
  ASSERT (v_legacy_proc_res->>'policy_id')::uuid = v_legacy_proc_policy_id, 'legacy processing policy id must remain unchanged';

  RESET ROLE;
  SELECT count(*) INTO v_row_count FROM public.order_insurance_policies WHERE order_id IN (v_order_active_id, v_order_proc_id);
  ASSERT v_row_count = 2, 'duplicate policy rows must not be inserted for orders with legacy order-level policies';
END;
$$;

-- 5. Verify attested finalizer enriches webhook-activated policies (active with NULL mycover_policy_id)
--    without permitting status regression back to failed.
DO $$
DECLARE
  v_secret text;
  v_owner_id uuid := gen_random_uuid();
  v_buyer_id uuid := gen_random_uuid();
  v_merchant_id uuid := gen_random_uuid();
  v_customer_id uuid := gen_random_uuid();
  v_order_id uuid := gen_random_uuid();
  v_product_id uuid := gen_random_uuid();
  v_merch_product_id uuid := gen_random_uuid();
  v_item_id uuid := gen_random_uuid();
  v_merch_item_id uuid := gen_random_uuid();
  v_policy_id uuid := gen_random_uuid();
  v_merch_policy_id uuid := gen_random_uuid();
  v_ref text := 'baci-act-' || v_order_id::text || '-' || v_item_id::text;
  v_issued_at text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_canonical text;
  v_sig text;
  v_claim_before jsonb;
  v_claim_after jsonb;
  v_enriched boolean;
  v_regressed boolean;
  v_policy_row RECORD;
BEGIN
  RESET ROLE;
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'insurance_activation_finalize_hmac_secret'
  LIMIT 1;

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_owner_id, 'owner-enrich@example.com', 'x', now(), now(), now()),
    (v_buyer_id, 'buyer-enrich@example.com', 'x', now(), now(), now());

  INSERT INTO public.merchants (id, user_id, business_name, slug, email)
  VALUES (v_merchant_id, v_owner_id, 'Enrich Merchant', 'enrich-' || substr(v_merchant_id::text, 1, 8), 'owner-enrich@example.com');

  INSERT INTO public.customers (id, merchant_id, user_id, email, first_name, last_name)
  VALUES (v_customer_id, v_merchant_id, v_buyer_id, 'buyer-enrich@example.com', 'Chidi', 'Obi');

  INSERT INTO public.products (id, merchant_id, name, price, status)
  VALUES
    (v_product_id, v_merchant_id, 'iPhone 16 Plus', 500000, 'active'),
    (v_merch_product_id, v_merchant_id, 'iPhone 16 Pro Max', 500000, 'active');

  INSERT INTO public.orders (id, merchant_id, customer_id, customer_name, customer_email, payment_status, shipping_status, subtotal, total)
  VALUES (v_order_id, v_merchant_id, v_customer_id, 'Chidi Obi', 'buyer-enrich@example.com', 'paid', 'delivered', 500000, 500000);

  INSERT INTO public.order_items (id, order_id, product_id, name, price, quantity, has_assurance, assurance_fee)
  VALUES
    (v_item_id, v_order_id, v_product_id, 'iPhone 16 Plus', 500000, 1, true, 25000),
    (v_merch_item_id, v_order_id, v_merch_product_id, 'iPhone 16 Pro Max', 500000, 1, true, 25000);

  -- Webhook marked row active via request_id before polling received mycover_policy_id
  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_request_id, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source
  ) VALUES (
    v_policy_id, v_order_id, v_item_id, v_customer_id, v_merchant_id,
    NULL, 'req_webhook_first_1', 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', v_ref,
    500000, 25000, 'active', '{"product_name":"iPhone 16 Plus"}'::jsonb, 'customer_activation'
  );

  -- Active merchant_confirm policy to verify direct cancelled/failed writes are blocked
  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_policy_number, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source
  ) VALUES (
    v_merch_policy_id, v_order_id, v_merch_item_id, v_customer_id, v_merchant_id,
    'mc_pol_merch_1', 'MCA-MERCH-1', 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'baci-merch-' || v_merch_item_id::text,
    500000, 25000, 'active', '{"product_name":"iPhone 16 Pro Max"}'::jsonb, 'merchant_confirm'
  );

  PERFORM set_config('request.jwt.claim.sub', v_buyer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_claim_before := public.claim_customer_insurance_activation(
    v_order_id, v_item_id, v_ref,
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'Sovereign Trust Insurance Plc', '{"product_name":"iPhone 16 Plus"}'::jsonb
  );
  ASSERT (v_claim_before->>'already_exists')::boolean = true, 'webhook-activated row should return already_exists = true';
  ASSERT v_claim_before->>'mycover_policy_id' IS NULL, 'webhook-activated row without mycover_policy_id must surface NULL';

  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_policy_id::text
    || E'\n' || 'active'
    || E'\n' || v_ref
    || E'\n' || 'req_webhook_first_1'
    || E'\n' || 'mc_pol_enrich_1'
    || E'\n' || 'MCA-ENRICH-1'
    || E'\n\n\n' || '25000.00'
    || E'\n\n\n\n\n'
    || E'\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_enriched := public.finalize_customer_insurance_activation(
    v_policy_id, 'active', v_ref, 'req_webhook_first_1', 'mc_pol_enrich_1', 'MCA-ENRICH-1',
    NULL, NULL, 25000, NULL, NULL, NULL, NULL, NULL,
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig),
    NULL
  );
  ASSERT v_enriched = true, 'attested finalizer should enrich webhook-activated policy with missing mycover_policy_id';

  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_policy_id::text
    || E'\n' || 'failed'
    || E'\n' || v_ref
    || E'\n\n\n\n\n\n\n\n\n\n' || 'late failure'
    || E'\n\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_regressed := public.finalize_customer_insurance_activation(
    v_policy_id, 'failed', v_ref, NULL, NULL, NULL,
    NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'late failure',
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig),
    NULL
  );
  ASSERT v_regressed = false, 'attested finalizer must not regress an active policy back to failed';

  v_claim_after := public.claim_customer_insurance_activation(
    v_order_id, v_item_id, v_ref,
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'Sovereign Trust Insurance Plc', '{"product_name":"iPhone 16 Plus"}'::jsonb
  );
  ASSERT v_claim_after->>'mycover_policy_id' = 'mc_pol_enrich_1', 'enriched claim must return populated mycover_policy_id';

  RESET ROLE;
  SELECT status, mycover_policy_id, mycover_policy_number
  INTO v_policy_row
  FROM public.order_insurance_policies
  WHERE id = v_policy_id;
  ASSERT v_policy_row.status = 'active', 'policy status must remain active';
  ASSERT v_policy_row.mycover_policy_id = 'mc_pol_enrich_1', 'enriched policy must store mycover_policy_id';
  ASSERT v_policy_row.mycover_policy_number = 'MCA-ENRICH-1', 'enriched policy must store mycover_policy_number';

  -- Merchant owner cannot flip an issued active policy back to failed or clear mycover_policy_id,
  -- while non-status notification metadata updates still succeed.
  PERFORM set_config('request.jwt.claim.sub', v_owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  BEGIN
    UPDATE public.order_insurance_policies
    SET status = 'failed'
    WHERE id = v_policy_id;
    ASSERT false, 'expected 42501 when merchant owner flips issued active policy to failed';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET mycover_policy_id = NULL
    WHERE id = v_policy_id;
    ASSERT false, 'expected 42501 when merchant owner clears issued mycover_policy_id';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET status = 'cancelled'
    WHERE id = v_policy_id;
    ASSERT false, 'expected 42501 when merchant owner cancels active customer_activation policy directly';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET status = 'cancelled'
    WHERE id = v_merch_policy_id;
    ASSERT false, 'expected 42501 when merchant owner cancels active merchant_confirm policy directly';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET status = 'failed'
    WHERE id = v_merch_policy_id;
    ASSERT false, 'expected 42501 when merchant owner fails active merchant_confirm policy directly';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  UPDATE public.order_insurance_policies
  SET expiry_reminder_sent_at = now()
  WHERE id = v_policy_id;

  RESET ROLE;
END;
$$;

-- 6. Verify merchant_confirm processing -> failed requires Vault-HMAC attestation
--    via fail_merchant_insurance_claim and direct writes cannot fail or clear initiated refs.
DO $$
DECLARE
  v_secret text;
  v_owner_id uuid := gen_random_uuid();
  v_staff_view_id uuid := gen_random_uuid();
  v_buyer_id uuid := gen_random_uuid();
  v_merchant_id uuid := gen_random_uuid();
  v_customer_id uuid := gen_random_uuid();
  v_order_id uuid := gen_random_uuid();
  v_product_uninit_id uuid := gen_random_uuid();
  v_product_init_id uuid := gen_random_uuid();
  v_product_active_id uuid := gen_random_uuid();
  v_item_uninit_id uuid := gen_random_uuid();
  v_item_init_id uuid := gen_random_uuid();
  v_item_active_id uuid := gen_random_uuid();
  v_uninit_policy_id uuid := gen_random_uuid();
  v_init_policy_id uuid := gen_random_uuid();
  v_active_policy_id uuid := gen_random_uuid();
  v_uninit_ref text := 'baci-merch-' || v_order_id::text || '-' || v_item_uninit_id::text;
  v_init_ref text := 'baci-merch-' || v_order_id::text || '-' || v_item_init_id::text;
  v_active_ref text := 'baci-merch-' || v_order_id::text || '-' || v_item_active_id::text;
  v_issued_at text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_canonical text;
  v_sig text;
  v_wrong_canonical text;
  v_wrong_sig text;
  v_failed_ok boolean;
  v_active_ok boolean;
  v_init_row RECORD;
  v_active_status text;
BEGIN
  RESET ROLE;
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'insurance_activation_finalize_hmac_secret'
  LIMIT 1;

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_owner_id, 'owner-merch-fail@example.com', 'x', now(), now(), now()),
    (v_staff_view_id, 'staff-view-merch@example.com', 'x', now(), now(), now()),
    (v_buyer_id, 'buyer-merch-fail@example.com', 'x', now(), now(), now());

  INSERT INTO public.merchants (id, user_id, business_name, slug, email)
  VALUES (v_merchant_id, v_owner_id, 'Merch Fail Guard', 'merch-fail-' || substr(v_merchant_id::text, 1, 8), 'owner-merch-fail@example.com');

  INSERT INTO public.staff_members (id, merchant_id, user_id, email, role, permissions, status)
  VALUES (
    gen_random_uuid(),
    v_merchant_id,
    v_staff_view_id,
    'staff-view-merch@example.com',
    'sales_rep',
    '{"orders":{"view":true,"edit":false}}'::jsonb,
    'active'
  );

  INSERT INTO public.customers (id, merchant_id, user_id, email, first_name, last_name)
  VALUES (v_customer_id, v_merchant_id, v_buyer_id, 'buyer-merch-fail@example.com', 'Sade', 'Bello');

  INSERT INTO public.products (id, merchant_id, name, price, status)
  VALUES
    (v_product_uninit_id, v_merchant_id, 'iPhone 16', 500000, 'active'),
    (v_product_init_id, v_merchant_id, 'iPhone 16 Pro', 500000, 'active'),
    (v_product_active_id, v_merchant_id, 'iPhone 16 Pro Max', 500000, 'active');

  INSERT INTO public.orders (id, merchant_id, customer_id, customer_name, customer_email, payment_status, shipping_status, subtotal, total)
  VALUES (v_order_id, v_merchant_id, v_customer_id, 'Sade Bello', 'buyer-merch-fail@example.com', 'paid', 'delivered', 1500000, 1500000);

  INSERT INTO public.order_items (id, order_id, product_id, name, price, quantity, has_assurance, assurance_fee)
  VALUES
    (v_item_uninit_id, v_order_id, v_product_uninit_id, 'iPhone 16', 500000, 1, true, 25000),
    (v_item_init_id, v_order_id, v_product_init_id, 'iPhone 16 Pro', 500000, 1, true, 25000),
    (v_item_active_id, v_order_id, v_product_active_id, 'iPhone 16 Pro Max', 500000, 1, true, 25000);

  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source
  ) VALUES (
    v_uninit_policy_id, v_order_id, v_item_uninit_id, v_customer_id, v_merchant_id,
    NULL, 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', v_uninit_ref,
    500000, 25000, 'processing', '{"product_name":"iPhone 16"}'::jsonb, 'merchant_confirm'
  );

  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_request_id, mycover_provider_reference_id,
    mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source
  ) VALUES (
    v_init_policy_id, v_order_id, v_item_init_id, v_customer_id, v_merchant_id,
    NULL, 'req_merch_init_1', 'prov_merch_init_1',
    'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', v_init_ref,
    500000, 25000, 'processing', '{"product_name":"iPhone 16 Pro"}'::jsonb, 'merchant_confirm'
  );

  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_policy_number, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, items_insured, source
  ) VALUES (
    v_active_policy_id, v_order_id, v_item_active_id, v_customer_id, v_merchant_id,
    'mc_pol_merch_active_1', 'MCA-MERCH-ACTIVE-1', 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', v_active_ref,
    500000, 25000, 'active', '{"product_name":"iPhone 16 Pro Max"}'::jsonb, 'merchant_confirm'
  );

  -- Build valid signed proof (`status = 'merchant_failed'`) and wrong-status proof (`status = 'failed'`)
  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_order_id::text
    || E'\n' || 'merchant_failed'
    || E'\n' || v_init_ref
    || E'\n\n\n\n\n\n\n\n\n\n' || 'Provider rejected request'
    || E'\n\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');

  v_wrong_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_order_id::text
    || E'\n' || 'failed'
    || E'\n' || v_init_ref
    || E'\n\n\n\n\n\n\n\n\n\n' || 'Provider rejected request'
    || E'\n\n' || v_issued_at;
  v_wrong_sig := encode(extensions.hmac(v_wrong_canonical, v_secret, 'sha256'), 'hex');

  -- Authenticated merchant owner cannot fail uninitiated or initiated rows directly,
  -- nor clear initiated provider references, nor call fail_merchant_insurance_claim without valid proof.
  PERFORM set_config('request.jwt.claim.sub', v_owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  BEGIN
    UPDATE public.order_insurance_policies
    SET status = 'failed'
    WHERE id = v_uninit_policy_id;
    ASSERT false, 'expected 42501 when merchant owner directly fails uninitiated processing policy';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET status = 'failed'
    WHERE id = v_init_policy_id;
    ASSERT false, 'expected 42501 when merchant owner directly fails initiated processing policy';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET mycover_request_id = NULL
    WHERE id = v_init_policy_id;
    ASSERT false, 'expected 42501 when merchant owner directly clears mycover_request_id on processing policy';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    UPDATE public.order_insurance_policies
    SET mycover_provider_reference_id = NULL
    WHERE id = v_init_policy_id;
    ASSERT false, 'expected 42501 when merchant owner directly clears mycover_provider_reference_id on processing policy';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    PERFORM public.fail_merchant_insurance_claim(
      v_merchant_id, v_order_id, v_init_ref, 'Provider rejected request', NULL
    );
    ASSERT false, 'expected 42501 for NULL proof on fail_merchant_insurance_claim';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    PERFORM public.fail_merchant_insurance_claim(
      v_merchant_id, v_order_id, v_init_ref, 'Provider rejected request',
      jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_wrong_sig)
    );
    ASSERT false, 'expected 42501 for wrong-status proof on fail_merchant_insurance_claim';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  -- View-only staff cannot fail even with a valid proof
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_staff_view_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  BEGIN
    PERFORM public.fail_merchant_insurance_claim(
      v_merchant_id, v_order_id, v_init_ref, 'Provider rejected request',
      jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
    );
    ASSERT false, 'expected 42501 when orders:view-only staff calls fail_merchant_insurance_claim';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  -- Merchant owner with valid Vault HMAC proof transitions initiated processing -> failed,
  -- and active policies return false without mutating.
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_failed_ok := public.fail_merchant_insurance_claim(
    v_merchant_id, v_order_id, v_init_ref, 'Provider rejected request',
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
  );
  ASSERT v_failed_ok = true, 'attested fail_merchant_insurance_claim must transition processing row to failed';

  v_canonical := 'insurance-activation-finalize:v1'
    || E'\n' || v_order_id::text
    || E'\n' || 'merchant_failed'
    || E'\n' || v_active_ref
    || E'\n\n\n\n\n\n\n\n\n\n' || 'Attempted active fail'
    || E'\n\n' || v_issued_at;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_active_ok := public.fail_merchant_insurance_claim(
    v_merchant_id, v_order_id, v_active_ref, 'Attempted active fail',
    jsonb_build_object('version', 'insurance-activation-finalize:v1', 'issued_at', v_issued_at, 'signature', v_sig)
  );
  ASSERT v_active_ok = false, 'fail_merchant_insurance_claim must return false for active policy';

  RESET ROLE;
  SELECT status, activation_failure_reason
  INTO v_init_row
  FROM public.order_insurance_policies
  WHERE id = v_init_policy_id;
  ASSERT v_init_row.status = 'failed', 'initiated processing row must now have status = failed';
  ASSERT v_init_row.activation_failure_reason = 'Provider rejected request',
    'initiated processing row must persist trimmed activation_failure_reason';

  SELECT status INTO v_active_status
  FROM public.order_insurance_policies
  WHERE id = v_active_policy_id;
  ASSERT v_active_status = 'active', 'active merchant policy must remain active';
END;
$$;

ROLLBACK;
