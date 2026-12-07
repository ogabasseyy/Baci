-- Transactional regression test for Pay for Me payment links, HMAC-bounded
-- transaction/DVA writes, Credit Direct token issuance, and Oxygen borrower
-- claim without violating existing Oxygen payment-rail origin guards.
BEGIN;

DO $$
DECLARE
  v_secret text := repeat('p', 32);
  v_existing_secret text;
  v_merchant_owner uuid := 'c9000000-0000-4000-8000-000000000001';
  v_requester_user uuid := 'c9000000-0000-4000-8000-000000000002';
  v_borrower_user uuid := 'c9000000-0000-4000-8000-000000000003';
  v_other_user uuid := 'c9000000-0000-4000-8000-000000000004';
  v_merchant_id uuid := 'c9000000-0000-4000-8000-000000000010';
  v_requester_customer_id uuid := 'c9000000-0000-4000-8000-000000000020';
  v_order_full_id uuid := 'c9000000-0000-4000-8000-000000000030';
  v_order_oxygen_id uuid := 'c9000000-0000-4000-8000-000000000031';
  v_order_non_pfm_id uuid := 'c9000000-0000-4000-8000-000000000032';
  v_order_cd_id uuid := 'c9000000-0000-4000-8000-000000000033';
  v_order_crypto_id uuid := 'c9000000-0000-4000-8000-000000000034';
  v_order_cancelled_dva_id uuid := 'c9000000-0000-4000-8000-000000000035';
  v_order_cd_race_id uuid := 'c9000000-0000-4000-8000-000000000036';
  v_order_dva_id uuid := 'c9000000-0000-4000-8000-000000000037';
  v_order_switch_id uuid := 'c9000000-0000-4000-8000-000000000038';
  v_slug text := 'pfm-test-store';
  v_tracking_full text := 'trk_pfm_full_000000000000000001';
  v_tracking_oxygen text := 'trk_pfm_oxy_000000000000000002';
  v_tracking_cd text := 'trk_pfm_cd_0000000000000000003';
  v_tracking_crypto text := 'trk_pfm_cry_00000000000000004';
  v_tracking_cancelled text := 'trk_pfm_can_00000000000000005';
  v_tracking_cd_race text := 'trk_pfm_cdr_00000000000000006';
  v_tracking_dva text := 'trk_pfm_dva_00000000000000007';
  v_link_full record;
  v_link_replay record;
  v_link_oxygen record;
  v_link_cd record;
  v_link_crypto record;
  v_link_cancelled record;
  v_link_cd_race record;
  v_link_dva record;
  v_link_switched record;
  v_switched_method text;
  v_cd_race_token record;
  v_race_method text;
  v_rls_count integer;
  v_rls_link_count integer;
  v_rls_wf_count integer;
  v_preserved_customer_id uuid;
  v_oxy_wf jsonb;
  v_oxy_status jsonb;
  v_runtime_def text;
  v_req record;
  v_ctx record;
  v_tx_id uuid;
  v_issued_at text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_assigned_at timestamptz := now();
  v_expires_at timestamptz := now() + interval '90 minutes';
  v_assigned_at_text text := to_char(v_assigned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_expires_at_text text := to_char(v_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_tx_sig text;
  v_tx_proof jsonb;
  v_confirm_sig text;
  v_confirm_proof jsonb;
  v_fail_sig text;
  v_fail_proof jsonb;
  v_failed_retired boolean;
  v_dva_claim_id_1 uuid := 'c9000000-0000-4000-8000-000000000091';
  v_dva_claim_id_2 uuid := 'c9000000-0000-4000-8000-000000000092';
  v_wallet_id uuid := 'c9000000-0000-4000-8000-000000000099';
  v_dva_claim_sig text;
  v_dva_claim_proof jsonb;
  v_dva_claim_res record;
  v_dva_sig text;
  v_dva_proof jsonb;
  v_dva_status text;
  v_dva_email text;
  v_dva_email_source text;
  v_order_email text;
  v_snap record;
  v_cd_sig text;
  v_cd_proof jsonb;
  v_cd_token record;
  v_cd_method text;
  v_cd_status text;
  v_cd_completion jsonb;
  v_reconciliation_count integer;
  v_claim record;
  v_claim_again record;
  v_oxy_ctx record;
  v_track record;
BEGIN
  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
      INTO v_existing_secret
      USING 'service_role_key';

    IF v_existing_secret IS NOT NULL THEN
      v_secret := v_existing_secret;
    ELSIF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'vault' AND p.proname = 'create_secret'
    ) THEN
      PERFORM vault.create_secret(v_secret, 'service_role_key');
    ELSIF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'vault'
        AND c.relname = 'decrypted_secrets'
        AND c.relkind = 'r'
    ) THEN
      INSERT INTO vault.decrypted_secrets (name, decrypted_secret)
      VALUES ('service_role_key', v_secret);
    END IF;
  END IF;

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
  ) VALUES
    (v_merchant_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner@pfm.test', 'x', now(), now(), now(), '{}', '{}'),
    (v_requester_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'requester@pfm.test', 'x', now(), now(), now(), '{}', '{"first_name":"Bassey","last_name":"Okon"}'),
    (v_borrower_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'borrower@pfm.test', 'x', now(), now(), now(), '{}', '{"first_name":"Ada","last_name":"Eze"}'),
    (v_other_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'other@pfm.test', 'x', now(), now(), now(), '{}', '{}');

  INSERT INTO public.merchants (id, user_id, email, business_name, slug, country, paystack_subaccount_code)
  VALUES (v_merchant_id, v_merchant_owner, 'owner@pfm.test', 'PFM Test Store', v_slug, 'NG', 'ACCT_pfm_test_123');

  INSERT INTO public.merchant_feature_settings (
    merchant_id, paystack_enabled, korapay_enabled, juicyway_enabled,
    wallet_paystack_dva_enabled, credit_direct_enabled, credit_direct_min_amount,
    credit_direct_max_amount, oxygen_enabled
  ) VALUES (
    v_merchant_id, true, true, true, true, true, 10000, 5000000, true
  )
  ON CONFLICT (merchant_id) DO UPDATE SET
    paystack_enabled = EXCLUDED.paystack_enabled,
    korapay_enabled = EXCLUDED.korapay_enabled,
    juicyway_enabled = EXCLUDED.juicyway_enabled,
    wallet_paystack_dva_enabled = EXCLUDED.wallet_paystack_dva_enabled,
    credit_direct_enabled = EXCLUDED.credit_direct_enabled,
    credit_direct_min_amount = EXCLUDED.credit_direct_min_amount,
    credit_direct_max_amount = EXCLUDED.credit_direct_max_amount,
    oxygen_enabled = EXCLUDED.oxygen_enabled;

  INSERT INTO oxygen_private.partner_workers (partner_reference, worker_user_id)
  VALUES ('pfm-oxygen-fixture', v_merchant_owner)
  ON CONFLICT (partner_reference, worker_user_id) DO NOTHING;

  INSERT INTO oxygen_private.runtime_bindings (
    merchant_id, worker_user_id, partner_reference, environment, enabled
  ) VALUES (
    v_merchant_id, v_merchant_owner, 'pfm-oxygen-fixture', 'production', true
  )
  ON CONFLICT (merchant_id) DO UPDATE SET
    worker_user_id = EXCLUDED.worker_user_id,
    partner_reference = EXCLUDED.partner_reference,
    environment = 'production',
    enabled = true;

  IF pg_catalog.to_regclass('oxygen_private.production_admission_policy') IS NOT NULL THEN
    INSERT INTO oxygen_private.production_admission_policy (merchant_id, mode)
    VALUES (v_merchant_id, 'open')
    ON CONFLICT (merchant_id) DO UPDATE SET mode = 'open';
  END IF;

  INSERT INTO public.customers (id, merchant_id, user_id, first_name, last_name, email)
  VALUES (v_requester_customer_id, v_merchant_id, v_requester_user, 'Bassey', 'Okon', 'requester@pfm.test');

  INSERT INTO public.orders (
    id, merchant_id, customer_id, order_number, customer_name, customer_email,
    customer_phone, subtotal, shipping_fee, total, currency,
    payment_status, shipping_status, payment_method, tracking_token
  ) VALUES
    (v_order_full_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-001', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 150000, 0, 150000, 'NGN', 'unpaid', 'pending', 'payforme', v_tracking_full),
    (v_order_oxygen_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-002', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 200000, 0, 200000, 'NGN', 'unpaid', 'pending', 'payforme', v_tracking_oxygen),
    (v_order_non_pfm_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-003', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 50000, 0, 50000, 'NGN', 'unpaid', 'pending', 'paystack', 'trk_non_pfm_00000000000003'),
    (v_order_cd_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-004', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 180000, 0, 180000, 'NGN', 'unpaid', 'pending', 'payforme', v_tracking_cd),
    (v_order_crypto_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-005', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 160000, 0, 160000, 'NGN', 'unpaid', 'pending', 'payforme', v_tracking_crypto),
    (v_order_cancelled_dva_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-006', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 140000, 0, 140000, 'NGN', 'unpaid', 'pending', 'payforme', v_tracking_cancelled),
    (v_order_cd_race_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-007', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 175000, 0, 175000, 'NGN', 'unpaid', 'pending', 'payforme', v_tracking_cd_race),
    (v_order_dva_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-008', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 150000, 0, 150000, 'NGN', 'unpaid', 'pending', 'payforme', v_tracking_dva),
    (v_order_switch_id, v_merchant_id, v_requester_customer_id, 'ORD-PFM-009', 'Bassey Okon', 'requester@pfm.test', '+2348011111111', 80000, 0, 80000, 'NGN', 'unpaid', 'pending', 'paystack', 'trk_pfm_switch_clean_0000000009');

  -- Attach a pending transaction to v_order_non_pfm_id to prove an order with an
  -- active competing payment rail cannot switch to Pay for Me on replay.
  INSERT INTO public.transactions (
    merchant_id, order_id, transaction_type, amount, currency, status,
    gateway, gateway_reference
  ) VALUES (
    v_merchant_id, v_order_non_pfm_id, 'payment', 50000, 'NGN', 'pending',
    'paystack', 'BAC-PFM-NON-PFM-LOCK-001'
  );

  -- 1. Creating link for a non-payforme order with an active payment rail raises order_payment_rail_locked,
  -- while an untouched unpaid order replayed with Pay for Me transitions cleanly to payforme.
  BEGIN
    PERFORM * FROM public.create_storefront_pay_for_me_link(
      v_order_non_pfm_id, v_merchant_id, 'trk_non_pfm_00000000000003', 'Friend', 'f@pfm.test', 'Note'
    );
    RAISE EXCEPTION 'Locked non-payforme order created a Pay for Me link';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'order_payment_rail_locked' THEN RAISE; END IF;
  END;

  SELECT * INTO v_link_switched
  FROM public.create_storefront_pay_for_me_link(
    v_order_switch_id, v_merchant_id, 'trk_pfm_switch_clean_0000000009', 'Friend', NULL, NULL
  );
  SELECT o.payment_method INTO v_switched_method
  FROM public.orders o WHERE o.id = v_order_switch_id;
  IF v_link_switched.token IS NULL OR v_switched_method <> 'payforme' THEN
    RAISE EXCEPTION 'Expected untouched replayed order to transition to payforme (method=%, token=%)',
      v_switched_method, v_link_switched.token;
  END IF;

  -- 2. Create Pay for Me link + verify idempotent replay returns same token.
  SELECT * INTO v_link_full
  FROM public.create_storefront_pay_for_me_link(
    v_order_full_id, v_merchant_id, v_tracking_full, 'Tunde', 'tunde@pfm.test', 'Please help with this!'
  );
  IF v_link_full.token IS NULL OR v_link_full.requester_display_name <> 'Bassey O.' THEN
    RAISE EXCEPTION 'Unexpected created Pay for Me link: %', v_link_full;
  END IF;

  SELECT * INTO v_link_replay
  FROM public.create_storefront_pay_for_me_link(
    v_order_full_id, v_merchant_id, v_tracking_full, 'Changed', 'changed@pfm.test', 'Changed'
  );
  IF v_link_replay.token IS DISTINCT FROM v_link_full.token
     OR v_link_replay.payer_name IS DISTINCT FROM 'Tunde' THEN
    RAISE EXCEPTION 'Pay for Me link replay did not preserve original row';
  END IF;

  -- 3. Tracking RPC returns pay_for_me_token ONLY on token lookup.
  SELECT * INTO v_track
  FROM public.get_order_tracking(v_slug, NULL, NULL, NULL, v_tracking_full);
  IF v_track.pay_for_me_token IS DISTINCT FROM v_link_full.token THEN
    RAISE EXCEPTION 'get_order_tracking token lookup missing pay_for_me_token';
  END IF;

  SELECT * INTO v_track
  FROM public.get_order_tracking(v_slug, v_order_full_id, NULL, 'requester@pfm.test', NULL);
  IF v_track.pay_for_me_token IS NOT NULL THEN
    RAISE EXCEPTION 'get_order_tracking email lookup leaked pay_for_me_token';
  END IF;

  -- 4. Public read projection returns PII-free data and payment capabilities.
  SELECT * INTO v_req
  FROM public.get_storefront_pay_for_me_request(v_slug, v_link_full.token);
  IF v_req.order_id <> v_order_full_id
     OR v_req.requester_display_name <> 'Bassey O.'
     OR v_req.outstanding_balance <> 150000
     OR v_req.credit_direct_enabled IS NOT TRUE
     OR v_req.oxygen_available IS NOT TRUE THEN
    RAISE EXCEPTION 'Unexpected public Pay for Me request projection';
  END IF;

  -- 5. Transaction writer rejects forged/missing HMAC proof.
  BEGIN
    PERFORM public.create_pay_for_me_payment_transaction(
      v_slug, v_link_full.token, 150000, 'NGN', 'paystack', 'BAC-FORGED-001',
      2000, 148000, 'payer@pfm.test', 'Tunde', NULL, '{}'::jsonb, '{}'::jsonb
    );
    RAISE EXCEPTION 'Forged transaction proof was accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'invalid_server_proof' THEN RAISE; END IF;
  END;

  -- 6. Valid server HMAC proof creates pending transaction & snapshot verifies it.
  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_full_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'paystack' || E'\n' || 'BAC-PFM-VALID-001'
        || E'\n' || '150000.00' || E'\n' || 'NGN'
        || E'\n' || '2050.00' || E'\n' || '147950.00'
        || E'\n' || '' || E'\n' || '' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );

    v_tx_id := public.create_pay_for_me_payment_transaction(
      v_slug, v_link_full.token, 150000, 'NGN', 'paystack', 'BAC-PFM-VALID-001',
      2050, 147950, 'payer@pfm.test', 'Tunde', NULL, '{}'::jsonb, v_tx_proof
    );
    IF v_tx_id IS NULL THEN
      RAISE EXCEPTION 'Expected transaction id from valid proof';
    END IF;

    SELECT * INTO v_snap
    FROM public.get_pay_for_me_payment_reference_snapshot(v_link_full.token, 'BAC-PFM-VALID-001');
    IF v_snap.transaction_id <> v_tx_id OR v_snap.amount <> 150000 THEN
      RAISE EXCEPTION 'Pay for Me reference snapshot mismatch';
    END IF;

    -- Direct anon caller without valid server confirmation proof is rejected.
    BEGIN
      PERFORM public.flag_pay_for_me_payment_provider_confirmed(
        v_link_full.token, 'BAC-PFM-VALID-001', '{}'::jsonb
      );
      RAISE EXCEPTION 'Forged confirmation proof was accepted';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'invalid_confirmation_proof' THEN RAISE; END IF;
    END;

    -- Valid server confirmation proof sets guest_provider_confirmed once.
    v_confirm_sig := encode(
      extensions.hmac(
        'pay-for-me-confirm:v1' || E'\n' || 'pay_for_me_provider_confirm'
        || E'\n' || v_link_full.token || E'\n' || 'BAC-PFM-VALID-001'
        || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_confirm_proof := jsonb_build_object(
      'version', 'pay-for-me-confirm:v1',
      'scope', 'pay_for_me_provider_confirm',
      'issued_at', v_issued_at,
      'signature', v_confirm_sig
    );
    IF public.flag_pay_for_me_payment_provider_confirmed(
      v_link_full.token, 'BAC-PFM-VALID-001', v_confirm_proof
    ) IS NOT TRUE THEN
      RAISE EXCEPTION 'Expected first confirmation flag to return true';
    END IF;

    -- Reverse-order mutual exclusion: an order with an existing pending card tx MUST reject DVA claim & reservation.
    v_dva_claim_sig := encode(
      extensions.hmac(
        'pay-for-me-dva-claim:v1' || E'\n' || 'pay_for_me_dva_claim'
        || E'\n' || v_link_full.token || E'\n' || v_dva_claim_id_1::text
        || E'\n' || 'false' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_claim_proof := jsonb_build_object(
      'version', 'pay-for-me-dva-claim:v1',
      'scope', 'pay_for_me_dva_claim',
      'issued_at', v_issued_at,
      'signature', v_dva_claim_sig
    );
    SELECT * INTO v_dva_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_full.token, v_dva_claim_id_1, false, v_dva_claim_proof
    );
    IF v_dva_claim_res.status <> 'ineligible' THEN
      RAISE EXCEPTION 'Expected ineligible DVA claim while pending card tx exists, got %', v_dva_claim_res.status;
    END IF;

    v_dva_sig := encode(
      extensions.hmac(
        'paystack-dva-reservation:v1' || E'\n' || 'paystack_dva_reservation'
        || E'\n' || v_order_full_id::text || E'\n' || 'payer@pfm.test'
        || E'\n' || '9900112233' || E'\n' || 'Wema Bank'
        || E'\n' || 'PFM Test / Tunde' || E'\n' || v_assigned_at_text
        || E'\n' || v_expires_at_text || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_proof := jsonb_build_object(
      'version', 'paystack-dva-reservation:v1',
      'scope', 'paystack_dva_reservation',
      'order_id', v_order_full_id::text,
      'customer_email', 'payer@pfm.test',
      'account_number', '9900112233',
      'bank_name', 'Wema Bank',
      'account_name', 'PFM Test / Tunde',
      'assigned_at', v_assigned_at_text,
      'expires_at', v_expires_at_text,
      'issued_at', v_issued_at,
      'signature', v_dva_sig
    );
    v_dva_status := public.reserve_pay_for_me_paystack_dva(
      v_slug, v_link_full.token, 'payer@pfm.test', '9900112233', 'Wema Bank',
      'PFM Test / Tunde', v_assigned_at, v_expires_at, v_dva_proof
    );
    IF v_dva_status <> 'ineligible' THEN
      RAISE EXCEPTION 'Expected ineligible DVA reservation while pending card tx exists, got %', v_dva_status;
    END IF;

    -- Reverse-order mutual exclusion: pending card tx MUST ALSO reject starting a Juicyway crypto session.
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_full_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'juicyway' || E'\n' || 'BAC-PFM-CARD-BLOCKS-CRYPTO-001'
        || E'\n' || '150000.00' || E'\n' || 'NGN'
        || E'\n' || '2000.00' || E'\n' || '148000.00'
        || E'\n' || '9500' || E'\n' || 'USDT' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );
    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_link_full.token, 150000, 'NGN', 'juicyway', 'BAC-PFM-CARD-BLOCKS-CRYPTO-001',
        2000, 148000, 'payer@pfm.test', 'Tunde', 'jw_blocked',
        jsonb_build_object('juicyway_expected_amount', 9500, 'juicyway_expected_currency', 'USDT'),
        v_tx_proof
      );
      RAISE EXCEPTION 'Juicyway crypto session was accepted while a pending card tx existed';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'transfer_instructions_active' THEN RAISE; END IF;
    END;

    -- Parallel card checkout protection: a second card session with a different
    -- reference MUST be rejected atomically while another payment tx is pending.
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_full_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'korapay' || E'\n' || 'BAC-PFM-PARALLEL-CARD-002'
        || E'\n' || '150000.00' || E'\n' || 'NGN'
        || E'\n' || '2000.00' || E'\n' || '148000.00'
        || E'\n' || '' || E'\n' || '' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );
    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_link_full.token, 150000, 'NGN', 'korapay', 'BAC-PFM-PARALLEL-CARD-002',
        2000, 148000, 'payer2@pfm.test', 'Second Payer', NULL, '{}'::jsonb, v_tx_proof
      );
      RAISE EXCEPTION 'Parallel card checkout session was accepted while a pending card tx existed';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'payment_attempt_in_progress' THEN RAISE; END IF;
    END;

    -- Retiring a terminal failed/abandoned attempt requires a valid HMAC proof,
    -- clears has_gateway_attempt on both public & payment projections, and
    -- allows a replacement card session cleanly.
    BEGIN
      PERFORM public.mark_pay_for_me_payment_failed(
        v_link_full.token, 'BAC-PFM-VALID-001', 'abandoned', '{}'::jsonb
      );
      RAISE EXCEPTION 'Forged fail proof was accepted';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'invalid_fail_proof' THEN RAISE; END IF;
    END;

    v_fail_sig := encode(
      extensions.hmac(
        'pay-for-me-fail:v1' || E'\n' || 'pay_for_me_provider_failed'
        || E'\n' || v_link_full.token || E'\n' || 'BAC-PFM-VALID-001'
        || E'\n' || 'abandoned' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_fail_proof := jsonb_build_object(
      'version', 'pay-for-me-fail:v1',
      'scope', 'pay_for_me_provider_failed',
      'issued_at', v_issued_at,
      'signature', v_fail_sig
    );
    v_failed_retired := public.mark_pay_for_me_payment_failed(
      v_link_full.token, 'BAC-PFM-VALID-001', 'abandoned', v_fail_proof
    );
    IF v_failed_retired IS NOT TRUE THEN
      RAISE EXCEPTION 'Expected mark_pay_for_me_payment_failed to retire pending tx';
    END IF;

    SELECT * INTO v_req FROM public.get_storefront_pay_for_me_request(v_slug, v_link_full.token);
    IF v_req.has_gateway_attempt IS TRUE THEN
      RAISE EXCEPTION 'Failed transaction still locked public Pay for Me options';
    END IF;

    -- Replacement card attempt succeeds once prior pending attempt is retired.
    v_tx_id := public.create_pay_for_me_payment_transaction(
      v_slug, v_link_full.token, 150000, 'NGN', 'korapay', 'BAC-PFM-PARALLEL-CARD-002',
      2000, 148000, 'payer2@pfm.test', 'Second Payer', NULL, '{}'::jsonb, v_tx_proof
    );
    IF v_tx_id IS NULL THEN
      RAISE EXCEPTION 'Replacement card session failed after retiring failed attempt';
    END IF;

    -- Clean Pay for Me order: DVA provisioning claim rejects forged proof, blocks concurrent card tx during lease, serializes concurrent claims, and returns existing DVA after insert.
    SELECT * INTO v_link_dva
    FROM public.create_storefront_pay_for_me_link(
      v_order_dva_id, v_merchant_id, v_tracking_dva, 'DVA Friend', NULL, NULL
    );

    BEGIN
      PERFORM * FROM public.claim_pay_for_me_dva_provisioning(
        v_slug, v_link_dva.token, v_dva_claim_id_1, false, '{}'::jsonb
      );
      RAISE EXCEPTION 'Forged DVA claim proof was accepted';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'invalid_dva_claim_proof' THEN RAISE; END IF;
    END;

    v_dva_claim_sig := encode(
      extensions.hmac(
        'pay-for-me-dva-claim:v1' || E'\n' || 'pay_for_me_dva_claim'
        || E'\n' || v_link_dva.token || E'\n' || v_dva_claim_id_1::text
        || E'\n' || 'false' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_claim_proof := jsonb_build_object(
      'version', 'pay-for-me-dva-claim:v1',
      'scope', 'pay_for_me_dva_claim',
      'issued_at', v_issued_at,
      'signature', v_dva_claim_sig
    );
    SELECT * INTO v_dva_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_dva.token, v_dva_claim_id_1, false, v_dva_claim_proof
    );
    IF v_dva_claim_res.status <> 'claimed' THEN
      RAISE EXCEPTION 'Expected claimed DVA lease, got %', v_dva_claim_res.status;
    END IF;

    -- While a DVA provisioning lease is in progress, gateway card tx creation MUST reject.
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_dva_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'paystack' || E'\n' || 'BAC-PFM-DVA-LEASE-BLOCK-001'
        || E'\n' || '150000.00' || E'\n' || 'NGN'
        || E'\n' || '2050.00' || E'\n' || '147950.00'
        || E'\n' || '' || E'\n' || '' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );
    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_link_dva.token, 150000, 'NGN', 'paystack', 'BAC-PFM-DVA-LEASE-BLOCK-001',
        2050, 147950, 'payer@pfm.test', 'Tunde', NULL, '{}'::jsonb, v_tx_proof
      );
      RAISE EXCEPTION 'Card transaction was accepted while a DVA provisioning lease was active';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'transfer_instructions_active' THEN RAISE; END IF;
    END;

    -- Concurrent second caller gets in_progress while lease is active.
    v_dva_claim_sig := encode(
      extensions.hmac(
        'pay-for-me-dva-claim:v1' || E'\n' || 'pay_for_me_dva_claim'
        || E'\n' || v_link_dva.token || E'\n' || v_dva_claim_id_2::text
        || E'\n' || 'false' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_claim_proof := jsonb_build_object(
      'version', 'pay-for-me-dva-claim:v1',
      'scope', 'pay_for_me_dva_claim',
      'issued_at', v_issued_at,
      'signature', v_dva_claim_sig
    );
    SELECT * INTO v_dva_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_dva.token, v_dva_claim_id_2, false, v_dva_claim_proof
    );
    IF v_dva_claim_res.status <> 'in_progress' THEN
      RAISE EXCEPTION 'Expected in_progress DVA lease for concurrent caller, got %', v_dva_claim_res.status;
    END IF;

    -- Valid DVA proof reserves paystack DVA.
    v_dva_sig := encode(
      extensions.hmac(
        'paystack-dva-reservation:v1' || E'\n' || 'paystack_dva_reservation'
        || E'\n' || v_order_dva_id::text || E'\n' || 'payer@pfm.test'
        || E'\n' || '9900112233' || E'\n' || 'Wema Bank'
        || E'\n' || 'PFM Test / Tunde' || E'\n' || v_assigned_at_text
        || E'\n' || v_expires_at_text || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_proof := jsonb_build_object(
      'version', 'paystack-dva-reservation:v1',
      'scope', 'paystack_dva_reservation',
      'order_id', v_order_dva_id::text,
      'customer_email', 'payer@pfm.test',
      'account_number', '9900112233',
      'bank_name', 'Wema Bank',
      'account_name', 'PFM Test / Tunde',
      'assigned_at', v_assigned_at_text,
      'expires_at', v_expires_at_text,
      'issued_at', v_issued_at,
      'signature', v_dva_sig
    );
    v_dva_status := public.reserve_pay_for_me_paystack_dva(
      v_slug, v_link_dva.token, 'payer@pfm.test', '9900112233', 'Wema Bank',
      'PFM Test / Tunde', v_assigned_at, v_expires_at, v_dva_proof
    );
    IF v_dva_status <> 'inserted' THEN
      RAISE EXCEPTION 'Expected inserted DVA reservation, got %', v_dva_status;
    END IF;

    -- DVA assignment snapshot MUST store the proof-validated payer email for webhook matching
    -- while keeping orders.customer_email bound to the original requester.
    SELECT opa.assignment_customer_email, opa.assignment_customer_email_source
    INTO v_dva_email, v_dva_email_source
    FROM public.order_payment_accounts opa
    WHERE opa.order_id = v_order_dva_id
      AND opa.provider = 'paystack'
      AND opa.account_number = '9900112233'
    ORDER BY opa.created_at DESC
    LIMIT 1;
    SELECT o.customer_email INTO v_order_email
    FROM public.orders o WHERE o.id = v_order_dva_id;
    IF v_dva_email IS DISTINCT FROM 'payer@pfm.test'
       OR v_dva_email_source IS DISTINCT FROM 'pay_for_me_payer'
       OR v_order_email IS DISTINCT FROM 'requester@pfm.test' THEN
      RAISE EXCEPTION 'Paystack DVA snapshot email mismatch (got email=%, source=%, order_email=%)',
        v_dva_email, v_dva_email_source, v_order_email;
    END IF;

    -- Subsequent claim immediately returns the single persisted account.
    SELECT * INTO v_dva_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_dva.token, v_dva_claim_id_2, false, v_dva_claim_proof
    );
    IF v_dva_claim_res.status <> 'existing' OR v_dva_claim_res.account_number <> '9900112233' THEN
      RAISE EXCEPTION 'Expected existing DVA account 9900112233, got % / %', v_dva_claim_res.status, v_dva_claim_res.account_number;
    END IF;

    -- Attempting to reserve a second distinct account for the same order returns existing_other.
    v_dva_sig := encode(
      extensions.hmac(
        'paystack-dva-reservation:v1' || E'\n' || 'paystack_dva_reservation'
        || E'\n' || v_order_dva_id::text || E'\n' || 'payer2@pfm.test'
        || E'\n' || '8877665544' || E'\n' || 'Wema Bank'
        || E'\n' || 'PFM Test / Second' || E'\n' || v_assigned_at_text
        || E'\n' || v_expires_at_text || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_proof := jsonb_build_object(
      'version', 'paystack-dva-reservation:v1',
      'scope', 'paystack_dva_reservation',
      'order_id', v_order_dva_id::text,
      'customer_email', 'payer2@pfm.test',
      'account_number', '8877665544',
      'bank_name', 'Wema Bank',
      'account_name', 'PFM Test / Second',
      'assigned_at', v_assigned_at_text,
      'expires_at', v_expires_at_text,
      'issued_at', v_issued_at,
      'signature', v_dva_sig
    );
    v_dva_status := public.reserve_pay_for_me_paystack_dva(
      v_slug, v_link_dva.token, 'payer2@pfm.test', '8877665544', 'Wema Bank',
      'PFM Test / Second', v_assigned_at, v_expires_at, v_dva_proof
    );
    IF v_dva_status <> 'existing_other' THEN
      RAISE EXCEPTION 'Expected existing_other for duplicate order DVA, got %', v_dva_status;
    END IF;

    -- Active DVA blocks starting a new card/crypto transaction on the same order.
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_dva_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'paystack' || E'\n' || 'BAC-PFM-DVA-BLOCK-001'
        || E'\n' || '150000.00' || E'\n' || 'NGN'
        || E'\n' || '2050.00' || E'\n' || '147950.00'
        || E'\n' || '' || E'\n' || '' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );
    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_link_dva.token, 150000, 'NGN', 'paystack', 'BAC-PFM-DVA-BLOCK-001',
        2050, 147950, 'payer@pfm.test', 'Tunde', NULL, '{}'::jsonb, v_tx_proof
      );
      RAISE EXCEPTION 'Card transaction was accepted while an active DVA existed';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'transfer_instructions_active' THEN RAISE; END IF;
    END;

    -- Even after the 90-minute protected matching window elapses, Paystack DVAs
    -- remain collectible as exact late matches so the order MUST stay locked
    -- and continue displaying the existing account instead of opening a second rail.
    UPDATE public.order_payment_accounts
    SET expires_at = now() - interval '10 minutes'
    WHERE order_id = v_order_dva_id
      AND provider = 'paystack';

    SELECT * INTO v_req FROM public.get_storefront_pay_for_me_request(v_slug, v_link_dva.token);
    IF COALESCE(v_req.virtual_account->>'account_number', '') <> '9900112233' THEN
      RAISE EXCEPTION 'Assigned Paystack DVA disappeared after 90-minute protected window';
    END IF;

    SELECT * INTO v_dva_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_dva.token, v_dva_claim_id_2, false, v_dva_claim_proof
    );
    IF v_dva_claim_res.status <> 'existing' OR v_dva_claim_res.account_number <> '9900112233' THEN
      RAISE EXCEPTION 'Expected existing DVA after 90-minute window, got % / %', v_dva_claim_res.status, v_dva_claim_res.account_number;
    END IF;

    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_link_dva.token, 150000, 'NGN', 'paystack', 'BAC-PFM-DVA-BLOCK-001',
        2050, 147950, 'payer@pfm.test', 'Tunde', NULL, '{}'::jsonb, v_tx_proof
      );
      RAISE EXCEPTION 'Card transaction was accepted after DVA protected window while external DVA remained collectible';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'transfer_instructions_active' THEN RAISE; END IF;
    END;

    -- Pending Juicyway crypto instructions survive reload and block other rails (card + DVA).
    SELECT * INTO v_link_crypto
    FROM public.create_storefront_pay_for_me_link(
      v_order_crypto_id, v_merchant_id, v_tracking_crypto, 'Sola', NULL, NULL
    );
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_crypto_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'juicyway' || E'\n' || 'BAC-PFM-CRYPTO-001'
        || E'\n' || '160000.00' || E'\n' || 'NGN'
        || E'\n' || '2000.00' || E'\n' || '158000.00'
        || E'\n' || '10000' || E'\n' || 'USDT' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );
    PERFORM public.create_pay_for_me_payment_transaction(
      v_slug, v_link_crypto.token, 160000, 'NGN', 'juicyway', 'BAC-PFM-CRYPTO-001',
      2000, 158000, 'sola@pfm.test', 'Sola', 'jw_sess_1',
      jsonb_build_object(
        'juicyway_expected_amount', 10000,
        'juicyway_expected_currency', 'USDT',
        'crypto_address', 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
        'crypto_chain', 'TRX',
        'crypto_currency', 'USDT',
        'crypto_amount', '100.00',
        'crypto_confirmation_time', '1-3 minutes'
      ),
      v_tx_proof
    );

    SELECT * INTO v_req
    FROM public.get_storefront_pay_for_me_request(v_slug, v_link_crypto.token);
    IF COALESCE(v_req.pending_crypto_payment->>'address', '') <> 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' THEN
      RAISE EXCEPTION 'Public Pay for Me request did not recover pending_crypto_payment: %', v_req.pending_crypto_payment;
    END IF;

    BEGIN
      PERFORM *
      FROM public.get_pay_for_me_payment_context(v_slug, v_link_crypto.token, NULL);
      RAISE EXCEPTION 'get_pay_for_me_payment_context succeeded without server proof';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'invalid_server_proof' THEN RAISE; END IF;
    END;

    SELECT * INTO v_ctx
    FROM public.get_pay_for_me_payment_context(
      v_slug,
      v_link_crypto.token,
      jsonb_build_object(
        'version', 'pay-for-me-context:v1',
        'scope', 'pay_for_me_payment_context',
        'issued_at', v_issued_at,
        'signature', encode(
          extensions.hmac(
            'pay-for-me-context:v1' || E'\n' || 'pay_for_me_payment_context'
            || E'\n' || v_slug || E'\n' || v_link_crypto.token || E'\n' || v_issued_at,
            v_secret, 'sha256'
          ), 'hex'
        )
      )
    );
    IF COALESCE(v_ctx.pending_crypto_payment->>'reference', '') <> 'BAC-PFM-CRYPTO-001' THEN
      RAISE EXCEPTION 'Payment context did not recover pending_crypto_payment: %', v_ctx.pending_crypto_payment;
    END IF;

    -- Pending crypto blocks creating a new Paystack card tx on the same order.
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_crypto_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'paystack' || E'\n' || 'BAC-PFM-CRYPTO-BLOCK-001'
        || E'\n' || '160000.00' || E'\n' || 'NGN'
        || E'\n' || '2000.00' || E'\n' || '158000.00'
        || E'\n' || '' || E'\n' || '' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );
    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_link_crypto.token, 160000, 'NGN', 'paystack', 'BAC-PFM-CRYPTO-BLOCK-001',
        2000, 158000, 'sola@pfm.test', 'Sola', NULL, '{}'::jsonb, v_tx_proof
      );
      RAISE EXCEPTION 'Card transaction was accepted while pending crypto address existed';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'transfer_instructions_active' THEN RAISE; END IF;
    END;

    -- Pending crypto also blocks DVA claim on the same order.
    v_dva_claim_sig := encode(
      extensions.hmac(
        'pay-for-me-dva-claim:v1' || E'\n' || 'pay_for_me_dva_claim'
        || E'\n' || v_link_crypto.token || E'\n' || v_dva_claim_id_1::text
        || E'\n' || 'false' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_claim_proof := jsonb_build_object(
      'version', 'pay-for-me-dva-claim:v1',
      'scope', 'pay_for_me_dva_claim',
      'issued_at', v_issued_at,
      'signature', v_dva_claim_sig
    );
    SELECT * INTO v_dva_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_crypto.token, v_dva_claim_id_1, false, v_dva_claim_proof
    );
    IF v_dva_claim_res.status <> 'ineligible' THEN
      RAISE EXCEPTION 'Expected ineligible DVA claim while pending crypto existed, got %', v_dva_claim_res.status;
    END IF;

    -- Order cancelled while external Paystack DVA call is in flight returns ineligible on reserve.
    SELECT * INTO v_link_cancelled
    FROM public.create_storefront_pay_for_me_link(
      v_order_cancelled_dva_id, v_merchant_id, v_tracking_cancelled, 'CancelTest', NULL, NULL
    );
    UPDATE public.orders
    SET cancelled_at = now(), shipping_status = 'cancelled'
    WHERE id = v_order_cancelled_dva_id;
    v_dva_sig := encode(
      extensions.hmac(
        'paystack-dva-reservation:v1' || E'\n' || 'paystack_dva_reservation'
        || E'\n' || v_order_cancelled_dva_id::text || E'\n' || 'cancel@pfm.test'
        || E'\n' || '7766554433' || E'\n' || 'Wema Bank'
        || E'\n' || 'PFM Test / Cancel' || E'\n' || v_assigned_at_text
        || E'\n' || v_expires_at_text || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_proof := jsonb_build_object(
      'version', 'paystack-dva-reservation:v1',
      'scope', 'paystack_dva_reservation',
      'order_id', v_order_cancelled_dva_id::text,
      'customer_email', 'cancel@pfm.test',
      'account_number', '7766554433',
      'bank_name', 'Wema Bank',
      'account_name', 'PFM Test / Cancel',
      'assigned_at', v_assigned_at_text,
      'expires_at', v_expires_at_text,
      'issued_at', v_issued_at,
      'signature', v_dva_sig
    );
    v_dva_status := public.reserve_pay_for_me_paystack_dva(
      v_slug, v_link_cancelled.token, 'cancel@pfm.test', '7766554433', 'Wema Bank',
      'PFM Test / Cancel', v_assigned_at, v_expires_at, v_dva_proof
    );
    IF v_dva_status <> 'ineligible' THEN
      RAISE EXCEPTION 'Expected ineligible when reserving DVA for cancelled order, got %', v_dva_status;
    END IF;
  END IF;

  -- 7. Bidirectional mutual exclusion between Pay in Full and Credit Direct,
  -- plus server HMAC proof protection and expired-DVA compatibility.
  SELECT * INTO v_link_cd
  FROM public.create_storefront_pay_for_me_link(
    v_order_cd_id, v_merchant_id, v_tracking_cd, 'Chidi', NULL, NULL
  );

  -- Link expiry MUST align with mark_abandoned_orders(72) (72 hours, not 7 days).
  IF v_link_cd.expires_at IS NULL
     OR v_link_cd.expires_at > now() + interval '73 hours'
     OR v_link_cd.expires_at < now() + interval '71 hours' THEN
    RAISE EXCEPTION 'Expected 72-hour Pay for Me link expiry, got %', v_link_cd.expires_at;
  END IF;

  -- Direct anon PostgREST call without server HMAC proof MUST fail closed.
  BEGIN
    PERFORM * FROM public.issue_pay_for_me_credit_direct_token(
      v_slug, v_link_cd.token, 'cd_pfm_unauth_001', 'chidi@pfm.test', NULL
    );
    RAISE EXCEPTION 'Unauthenticated Credit Direct activation succeeded without server proof';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'unauthorized' THEN RAISE; END IF;
  END;

  -- Paystack split-fee / 1-NGN minimum guard when Paystack is the sole configured rail.
  UPDATE public.merchant_feature_settings
  SET
    korapay_enabled = false,
    juicyway_enabled = false,
    credit_direct_enabled = false,
    oxygen_enabled = false
  WHERE merchant_id = v_merchant_id;

  IF private.pay_for_me_merchant_has_eligible_rail(v_merchant_id, 'NGN', 0.50, false, 0) THEN
    RAISE EXCEPTION 'Expected < 1 NGN Paystack-only order to be rejected as ineligible';
  END IF;
  IF private.pay_for_me_merchant_has_eligible_rail(v_merchant_id, 'NGN', 1000, false, 99000) THEN
    RAISE EXCEPTION 'Expected Paystack-only order whose platform fee + retained shipping >= amount to be rejected';
  END IF;
  IF NOT private.pay_for_me_merchant_has_eligible_rail(v_merchant_id, 'NGN', 1000, false, 90000) THEN
    RAISE EXCEPTION 'Expected Paystack-only order with feasible split fees to be accepted';
  END IF;

  UPDATE public.merchant_feature_settings
  SET
    korapay_enabled = true,
    juicyway_enabled = true,
    credit_direct_enabled = true,
    oxygen_enabled = true
  WHERE merchant_id = v_merchant_id;

  -- Regression: attaching savings/wallet local credit to an Oxygen-only Pay-for-Me
  -- order MUST fail atomically at insert time with pay_for_me_no_available_rail.
  UPDATE public.merchant_feature_settings
  SET
    paystack_enabled = false,
    korapay_enabled = false,
    juicyway_enabled = false,
    credit_direct_enabled = false,
    oxygen_enabled = true
  WHERE merchant_id = v_merchant_id;

  INSERT INTO public.customer_wallets (id, customer_id, merchant_id, available_balance)
  VALUES (v_wallet_id, v_requester_customer_id, v_merchant_id, 50000)
  ON CONFLICT DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_guard_pay_for_me_savings_redemption'
      AND tgrelid = 'public.customer_savings_redemptions'::regclass
  ) THEN
    RAISE EXCEPTION 'Expected trg_guard_pay_for_me_savings_redemption trigger on customer_savings_redemptions';
  END IF;

  BEGIN
    INSERT INTO public.customer_wallet_transactions (
      wallet_id, customer_id, merchant_id, type, amount, balance_after,
      source_type, source_id, status
    ) VALUES (
      v_wallet_id, v_requester_customer_id, v_merchant_id, 'redemption', 10000, 40000,
      'order_redemption', v_order_cd_id, 'completed'
    );
    RAISE EXCEPTION 'Expected Oxygen-only Pay-for-Me order wallet redemption to be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'pay_for_me_no_available_rail' THEN RAISE; END IF;
  END;

  UPDATE public.merchant_feature_settings
  SET
    paystack_enabled = true,
    korapay_enabled = true,
    juicyway_enabled = true,
    credit_direct_enabled = true,
    oxygen_enabled = true
  WHERE merchant_id = v_merchant_id;

  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    -- Order with existing gateway tx / active DVA MUST reject Credit Direct activation.
    v_cd_sig := encode(
      extensions.hmac(
        'pay-for-me-cd:v1' || E'\n' || 'pay_for_me_credit_direct_session'
        || E'\n' || v_slug || E'\n' || v_link_full.token
        || E'\n' || 'cd_pfm_blocked_001' || E'\n' || 'chidi@pfm.test'
        || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_cd_proof := jsonb_build_object(
      'version', 'pay-for-me-cd:v1',
      'scope', 'pay_for_me_credit_direct_session',
      'issued_at', v_issued_at,
      'signature', v_cd_sig
    );
    BEGIN
      PERFORM * FROM public.issue_pay_for_me_credit_direct_token(
        v_slug, v_link_full.token, 'cd_pfm_blocked_001', 'chidi@pfm.test', v_cd_proof
      );
      RAISE EXCEPTION 'Credit Direct session activated on order with active gateway attempt/DVA';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'order_not_payable' THEN RAISE; END IF;
    END;

    -- Clean Pay for Me order atomically activates Credit Direct (bnpl_pending) in ONE RPC
    -- without exposing checkout_token.
    v_cd_sig := encode(
      extensions.hmac(
        'pay-for-me-cd:v1' || E'\n' || 'pay_for_me_credit_direct_session'
        || E'\n' || v_slug || E'\n' || v_link_cd.token
        || E'\n' || 'cd_pfm_sess_001' || E'\n' || 'chidi@pfm.test'
        || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_cd_proof := jsonb_build_object(
      'version', 'pay-for-me-cd:v1',
      'scope', 'pay_for_me_credit_direct_session',
      'issued_at', v_issued_at,
      'signature', v_cd_sig
    );
    SELECT * INTO v_cd_token
    FROM public.issue_pay_for_me_credit_direct_token(
      v_slug, v_link_cd.token, 'cd_pfm_sess_001', 'chidi@pfm.test', v_cd_proof
    );
    IF v_cd_token.order_id IS DISTINCT FROM v_order_cd_id
       OR v_cd_token.signed_amount IS DISTINCT FROM 180000
       OR v_cd_token.resumed IS NOT FALSE
       OR v_cd_token.checkout_token IS NOT NULL
       OR v_cd_token.active_session_id IS DISTINCT FROM 'cd_pfm_sess_001' THEN
      RAISE EXCEPTION 'Atomic Credit Direct activation failed for Pay for Me';
    END IF;
    SELECT o.payment_method, o.payment_status INTO v_cd_method, v_cd_status
    FROM public.orders o WHERE o.id = v_order_cd_id;
    IF v_cd_method IS DISTINCT FROM 'credit_direct' OR v_cd_status IS DISTINCT FROM 'bnpl_pending' THEN
      RAISE EXCEPTION 'Expected atomic transition to credit_direct/bnpl_pending, got %/%', v_cd_method, v_cd_status;
    END IF;

    -- Second recipient with a different email MUST NOT hijack or supersede the active Credit Direct session.
    v_cd_sig := encode(
      extensions.hmac(
        'pay-for-me-cd:v1' || E'\n' || 'pay_for_me_credit_direct_session'
        || E'\n' || v_slug || E'\n' || v_link_cd.token
        || E'\n' || 'cd_pfm_sess_002' || E'\n' || 'other@pfm.test'
        || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_cd_proof := jsonb_build_object(
      'version', 'pay-for-me-cd:v1',
      'scope', 'pay_for_me_credit_direct_session',
      'issued_at', v_issued_at,
      'signature', v_cd_sig
    );
    BEGIN
      PERFORM * FROM public.issue_pay_for_me_credit_direct_token(
        v_slug, v_link_cd.token, 'cd_pfm_sess_002', 'other@pfm.test', v_cd_proof
      );
      RAISE EXCEPTION 'Second recipient was allowed to start a competing Credit Direct session';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'credit_direct_session_owner_mismatch' THEN RAISE; END IF;
    END;

    -- Original applicant resumes the exact existing session even after the
    -- merchant disables new Credit Direct applications.
    UPDATE public.merchant_feature_settings
    SET credit_direct_enabled = false
    WHERE merchant_id = v_merchant_id;

    v_cd_sig := encode(
      extensions.hmac(
        'pay-for-me-cd:v1' || E'\n' || 'pay_for_me_credit_direct_session'
        || E'\n' || v_slug || E'\n' || v_link_cd.token
        || E'\n' || 'cd_pfm_sess_ignored' || E'\n' || 'chidi@pfm.test'
        || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_cd_proof := jsonb_build_object(
      'version', 'pay-for-me-cd:v1',
      'scope', 'pay_for_me_credit_direct_session',
      'issued_at', v_issued_at,
      'signature', v_cd_sig
    );
    SELECT * INTO v_cd_token
    FROM public.issue_pay_for_me_credit_direct_token(
      v_slug, v_link_cd.token, 'cd_pfm_sess_ignored', 'chidi@pfm.test', v_cd_proof
    );
    IF v_cd_token.resumed IS NOT TRUE
       OR v_cd_token.active_session_id IS DISTINCT FROM 'cd_pfm_sess_001'
       OR v_cd_token.checkout_token IS NOT NULL THEN
      RAISE EXCEPTION 'Expected deterministic Credit Direct session resume for original applicant even after disablement';
    END IF;

    UPDATE public.merchant_feature_settings
    SET credit_direct_enabled = true
    WHERE merchant_id = v_merchant_id;

    -- Verify get_storefront_payment_settings exposes paystack_subaccount_configured.
    IF NOT EXISTS (
      SELECT 1 FROM public.get_storefront_payment_settings(v_merchant_id)
      WHERE paystack_subaccount_configured IS TRUE
    ) THEN
      RAISE EXCEPTION 'Expected get_storefront_payment_settings to report paystack_subaccount_configured = true';
    END IF;

    -- Recording Credit Direct SDK client-completion evidence via Pay-for-Me token requires valid server HMAC proof and populates reconciliation_review.
    BEGIN
      PERFORM public.record_pay_for_me_credit_direct_client_completion(
        v_slug, v_link_cd.token, 'cd_tx_pfm_999', 'cd_pfm_sess_001', NULL
      );
      RAISE EXCEPTION 'record_pay_for_me_credit_direct_client_completion succeeded without server proof';
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'invalid_server_proof' THEN RAISE; END IF;
    END;

    v_cd_completion := public.record_pay_for_me_credit_direct_client_completion(
      v_slug,
      v_link_cd.token,
      'cd_tx_pfm_999',
      'cd_pfm_sess_001',
      jsonb_build_object(
        'version', 'pay-for-me-cd-complete:v1',
        'scope', 'pay_for_me_credit_direct_client_completion',
        'issued_at', v_issued_at,
        'signature', encode(
          extensions.hmac(
            'pay-for-me-cd-complete:v1' || E'\n' || 'pay_for_me_credit_direct_client_completion'
            || E'\n' || v_slug || E'\n' || v_link_cd.token
            || E'\n' || 'cd_tx_pfm_999' || E'\n' || 'cd_pfm_sess_001'
            || E'\n' || v_issued_at,
            v_secret, 'sha256'
          ), 'hex'
        )
      )
    );
    IF COALESCE(v_cd_completion->>'status', '') <> 'pending_confirmation' THEN
      RAISE EXCEPTION 'Expected pending_confirmation from Pay for Me Credit Direct completion, got %', v_cd_completion;
    END IF;
    SELECT count(*) INTO v_reconciliation_count
    FROM public.reconciliation_review rr
    WHERE rr.order_id = v_order_cd_id
      AND rr.issue_type = 'credit_direct_confirmation_missing'
      AND rr.paystack_ref = 'cd_tx_pfm_999'
      AND rr.resolved_at IS NULL;
    IF v_reconciliation_count <> 1 THEN
      RAISE EXCEPTION 'Expected reconciliation_review recovery row for Pay for Me Credit Direct completion, found %', v_reconciliation_count;
    END IF;

    -- Once Credit Direct starts (bnpl_pending), Pay in Full gateway + DVA MUST be rejected.
    v_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_transaction'
        || E'\n' || v_order_cd_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'paystack' || E'\n' || 'BAC-PFM-CD-BLOCK-001'
        || E'\n' || '180000.00' || E'\n' || 'NGN'
        || E'\n' || '2050.00' || E'\n' || '177950.00'
        || E'\n' || '' || E'\n' || '' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_transaction',
      'issued_at', v_issued_at,
      'signature', v_tx_sig
    );
    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_link_cd.token, 180000, 'NGN', 'paystack', 'BAC-PFM-CD-BLOCK-001',
        2050, 177950, 'payer@pfm.test', 'Chidi', NULL, '{}'::jsonb, v_tx_proof
      );
      RAISE EXCEPTION 'Full payment transaction was accepted after Credit Direct started';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'credit_direct_payment_in_progress' THEN RAISE; END IF;
    END;

    v_dva_claim_sig := encode(
      extensions.hmac(
        'pay-for-me-dva-claim:v1' || E'\n' || 'pay_for_me_dva_claim'
        || E'\n' || v_link_cd.token || E'\n' || v_dva_claim_id_1::text
        || E'\n' || 'false' || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_dva_claim_proof := jsonb_build_object(
      'version', 'pay-for-me-dva-claim:v1',
      'scope', 'pay_for_me_dva_claim',
      'issued_at', v_issued_at,
      'signature', v_dva_claim_sig
    );
    SELECT * INTO v_dva_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_cd.token, v_dva_claim_id_1, false, v_dva_claim_proof
    );
    IF v_dva_claim_res.status <> 'ineligible' THEN
      RAISE EXCEPTION 'Expected ineligible DVA claim after Credit Direct started, got %', v_dva_claim_res.status;
    END IF;

    -- Regression: an expired historical Paystack DVA row MUST NOT block atomic
    -- Credit Direct activation in either issue_pay_for_me_credit_direct_token
    -- or set_credit_direct_session.
    SELECT * INTO v_link_cd_race
    FROM public.create_storefront_pay_for_me_link(
      v_order_cd_race_id, v_merchant_id, v_tracking_cd_race, 'Expired DVA Friend', NULL, NULL
    );
    INSERT INTO public.order_payment_accounts (
      order_id, merchant_id, provider, account_number, bank_name, account_name,
      assigned_at, expires_at
    ) VALUES (
      v_order_cd_race_id, v_merchant_id, 'paystack', '8877665544', 'Wema Bank',
      'PFM Test / Expired DVA', now() - interval '2 hours', now() - interval '30 minutes'
    );
    v_cd_sig := encode(
      extensions.hmac(
        'pay-for-me-cd:v1' || E'\n' || 'pay_for_me_credit_direct_session'
        || E'\n' || v_slug || E'\n' || v_link_cd_race.token
        || E'\n' || 'cd_pfm_expired_dva_001' || E'\n' || 'expired@pfm.test'
        || E'\n' || v_issued_at,
        v_secret,
        'sha256'
      ),
      'hex'
    );
    v_cd_proof := jsonb_build_object(
      'version', 'pay-for-me-cd:v1',
      'scope', 'pay_for_me_credit_direct_session',
      'issued_at', v_issued_at,
      'signature', v_cd_sig
    );
    SELECT * INTO v_cd_race_token
    FROM public.issue_pay_for_me_credit_direct_token(
      v_slug, v_link_cd_race.token, 'cd_pfm_expired_dva_001', 'expired@pfm.test', v_cd_proof
    );
    SELECT o.payment_method INTO v_race_method
    FROM public.orders o WHERE o.id = v_order_cd_race_id;
    IF v_cd_race_token.resumed IS NOT FALSE OR v_race_method IS DISTINCT FROM 'credit_direct' THEN
      RAISE EXCEPTION 'Expected Credit Direct activation to succeed over expired Paystack DVA, got %', v_race_method;
    END IF;
  END IF;

  -- 8. Oxygen borrower claim on a fresh Pay for Me order (zero transactions, zero DVA).
  SELECT * INTO v_link_oxygen
  FROM public.create_storefront_pay_for_me_link(
    v_order_oxygen_id, v_merchant_id, v_tracking_oxygen, 'Ada', NULL, NULL
  );

  -- Direct update without claim RPC MUST still be rejected by guard_oxygen_order_entry.
  BEGIN
    UPDATE public.orders SET payment_method = 'oxygen' WHERE id = v_order_oxygen_id;
    RAISE EXCEPTION 'Direct payforme->oxygen update bypassed guard';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'oxygen_previous_payment_unresolved' THEN RAISE; END IF;
  END;

  -- Authenticated borrower claims the order for Oxygen.
  PERFORM set_config('request.jwt.claim.sub', v_borrower_user::text, true);
  SELECT * INTO v_claim FROM public.claim_pay_for_me_for_oxygen(v_slug, v_link_oxygen.token);
  IF v_claim.order_id <> v_order_oxygen_id OR v_claim.already_claimed IS NOT FALSE THEN
    RAISE EXCEPTION 'Unexpected first Oxygen claim result';
  END IF;

  -- Same borrower re-claiming is idempotent.
  SELECT * INTO v_claim_again FROM public.claim_pay_for_me_for_oxygen(v_slug, v_link_oxygen.token);
  IF v_claim_again.order_id <> v_order_oxygen_id OR v_claim_again.already_claimed IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected idempotent Oxygen claim for same borrower';
  END IF;

  -- Borrower context RPC returns PII-free projection with borrower customer_id
  -- while orders.customer_id remains permanently bound to the original requester.
  SELECT o.customer_id INTO v_preserved_customer_id
  FROM public.orders o WHERE o.id = v_order_oxygen_id;
  IF v_preserved_customer_id IS DISTINCT FROM v_requester_customer_id THEN
    RAISE EXCEPTION 'Oxygen claim overwrote requester orders.customer_id (% vs %)',
      v_preserved_customer_id, v_requester_customer_id;
  END IF;

  SELECT * INTO v_oxy_ctx FROM public.get_pay_for_me_oxygen_context(v_order_oxygen_id);
  IF v_oxy_ctx.is_pay_for_me IS NOT TRUE
     OR v_oxy_ctx.requester_display_name <> 'Bassey O.'
     OR v_oxy_ctx.order_id <> v_order_oxygen_id
     OR v_oxy_ctx.customer_id IS NULL
     OR v_oxy_ctx.customer_id = v_requester_customer_id
     OR v_oxy_ctx.total <> 200000
     OR v_oxy_ctx.pay_for_me_token IS DISTINCT FROM v_link_oxygen.token THEN
    RAISE EXCEPTION 'Unexpected Oxygen Pay for Me context';
  END IF;

  -- Populate sensitive requester shipping_address to verify runtime redacts it for borrowers.
  UPDATE public.orders
  SET shipping_address = '{"street":"12 Secret Requester Ave","city":"Lagos","state":"Lagos","address":"12 Secret Requester Ave"}'::jsonb
  WHERE id = v_order_oxygen_id;

  -- Borrower can start an Oxygen workflow against the Pay-for-Me order without owning orders.customer_id,
  -- and public.oxygen_runtime('status', ...) MUST redact requester phone & shipping_address for borrowers
  -- while preserving accumulated production runtime migrations.
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_borrower_user::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_borrower_user::text, 'role', 'authenticated')::text, true);

  v_oxy_wf := public.oxygen_start_workflow(v_order_oxygen_id, 'web');
  IF COALESCE(v_oxy_wf->>'order_id', '') <> v_order_oxygen_id::text
     OR COALESCE(v_oxy_wf->>'environment', '') <> 'production' THEN
    RAISE EXCEPTION 'Borrower oxygen_start_workflow failed for Pay for Me order: %', v_oxy_wf;
  END IF;

  v_oxy_status := public.oxygen_runtime('status', (v_oxy_wf->>'id')::uuid);
  IF v_oxy_status::text LIKE '%8011111111%'
     OR v_oxy_status::text LIKE '%Secret Requester%'
     OR v_oxy_status::text LIKE '%requester@pfm.test%'
     OR COALESCE(v_oxy_status->>'checkoutPhone', '') <> ''
     OR COALESCE(v_oxy_status->'checkoutAddress'->>'street', '') <> ''
     OR COALESCE(v_oxy_status->'checkoutAddress'->>'city', '') <> ''
     OR COALESCE(v_oxy_status->'checkoutAddress'->>'state', '') <> '' THEN
    RAISE EXCEPTION 'oxygen_runtime leaked requester contact data to third-party borrower: %', v_oxy_status;
  END IF;

  RESET ROLE;
  v_runtime_def := pg_catalog.pg_get_functiondef('oxygen_private.runtime(text,uuid,jsonb)'::regprocedure);
  IF position('b.environment<>''staging''' in v_runtime_def) > 0
     OR position('''offers''' in v_runtime_def) = 0 THEN
    RAISE EXCEPTION 'oxygen_private.runtime lost accumulated production/offers migrations';
  END IF;

  -- True PostgreSQL RLS check: third-party borrower CANNOT directly select public.orders
  -- OR public.pay_for_me_links (protecting requester & intended-payer PII), CAN read
  -- their own public.oxygen_workflows row, while the original requester STILL retains
  -- full RLS ownership of public.orders and public.pay_for_me_links (and cannot read
  -- the borrower's private oxygen_workflows row).
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_borrower_user::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_borrower_user::text, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_rls_count FROM public.orders WHERE id = v_order_oxygen_id;
  IF v_rls_count <> 0 THEN
    RAISE EXCEPTION 'Third-party Oxygen borrower read requester order via RLS (% rows)', v_rls_count;
  END IF;
  SELECT count(*) INTO v_rls_link_count FROM public.pay_for_me_links WHERE order_id = v_order_oxygen_id;
  IF v_rls_link_count <> 0 THEN
    RAISE EXCEPTION 'Third-party Oxygen borrower read pay_for_me_links PII via RLS (% rows)', v_rls_link_count;
  END IF;
  SELECT count(*) INTO v_rls_wf_count FROM public.oxygen_workflows WHERE order_id = v_order_oxygen_id;
  IF v_rls_wf_count <> 1 THEN
    RAISE EXCEPTION 'Third-party Oxygen borrower could not read own oxygen_workflows via RLS (% rows)', v_rls_wf_count;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_requester_user::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_requester_user::text, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_rls_count FROM public.orders WHERE id = v_order_oxygen_id;
  IF v_rls_count <> 1 THEN
    RAISE EXCEPTION 'Original requester lost RLS visibility to their Pay for Me order (% rows)', v_rls_count;
  END IF;
  SELECT count(*) INTO v_rls_link_count FROM public.pay_for_me_links WHERE order_id = v_order_oxygen_id;
  IF v_rls_link_count <> 1 THEN
    RAISE EXCEPTION 'Original requester lost RLS visibility to their pay_for_me_links row (% rows)', v_rls_link_count;
  END IF;
  SELECT count(*) INTO v_rls_wf_count FROM public.oxygen_workflows WHERE order_id = v_order_oxygen_id;
  IF v_rls_wf_count <> 0 THEN
    RAISE EXCEPTION 'Original requester read third-party borrower oxygen_workflows via RLS (% rows)', v_rls_wf_count;
  END IF;
  RESET ROLE;

  -- A second borrower cannot steal an already-claimed Pay for Me order.
  PERFORM set_config('request.jwt.claim.sub', v_other_user::text, true);
  BEGIN
    PERFORM public.claim_pay_for_me_for_oxygen(v_slug, v_link_oxygen.token);
    RAISE EXCEPTION 'Second borrower stole already-claimed Oxygen Pay for Me order';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'pay_for_me_oxygen_already_claimed' THEN RAISE; END IF;
  END;

  -- Expired Pay-for-Me links MUST NOT be replayed or surfaced by get_order_tracking.
  UPDATE public.pay_for_me_links
  SET expires_at = now() - interval '1 minute'
  WHERE order_id = v_order_full_id;

  IF EXISTS (
    SELECT 1
    FROM public.create_storefront_pay_for_me_link(
      v_order_full_id, v_merchant_id, v_tracking_full, 'Replay', NULL, NULL
    )
  ) THEN
    RAISE EXCEPTION 'create_storefront_pay_for_me_link replayed an expired Pay for Me link';
  END IF;

  SELECT t.pay_for_me_token INTO v_tracked_token
  FROM public.get_order_tracking(v_slug, NULL, NULL, NULL, v_tracking_full) t
  LIMIT 1;
  IF v_tracked_token IS NOT NULL THEN
    RAISE EXCEPTION 'get_order_tracking surfaced an expired pay_for_me_token (%)', v_tracked_token;
  END IF;

  -- Post-expiry DVA recovery: brand-new claims are rejected after link expiry,
  -- while a pre-expiry indeterminate fence remains reconcilable and reservable
  -- so Paystack accounts created just before expiry are still recorded.
  DECLARE
    v_order_exp_dva_id uuid := 'c9000000-0000-4000-8000-00000000009f';
    v_tracking_exp_dva text := 'trk_pfm_expdva_000000000000009f';
    v_link_exp_dva record;
    v_exp_claim_1 uuid := 'c9000000-0000-4000-8000-00000000009a';
    v_exp_claim_2 uuid := 'c9000000-0000-4000-8000-00000000009b';
    v_exp_claim_sig text;
    v_exp_claim_proof jsonb;
    v_exp_claim_res record;
    v_exp_ctx record;
    v_exp_dva_sig text;
    v_exp_dva_proof jsonb;
    v_exp_dva_status text;
  BEGIN
    INSERT INTO public.orders (
      id, merchant_id, customer_id, order_number, customer_name, customer_email,
      customer_phone, subtotal, total, currency, payment_method, payment_status,
      shipping_status, tracking_token
    ) VALUES (
      v_order_exp_dva_id, v_merchant_id, v_requester_customer_id,
      'ORD-PFM-EXPDVA', 'Bassey Okon', 'requester@pfm.test', '+2348011112222',
      50000, 50000, 'NGN', 'payforme', 'unpaid', 'pending', v_tracking_exp_dva
    );

    SELECT * INTO v_link_exp_dva
    FROM public.create_storefront_pay_for_me_link(
      v_order_exp_dva_id, v_merchant_id, v_tracking_exp_dva, 'RecoveryFriend', NULL, NULL
    );

    -- Expire link BEFORE any DVA claim -> fresh claim MUST be ineligible.
    UPDATE public.pay_for_me_links
    SET expires_at = now() - interval '2 minutes'
    WHERE order_id = v_order_exp_dva_id;

    v_exp_claim_sig := encode(
      extensions.hmac(
        'pay-for-me-dva-claim:v1' || E'\n' || 'pay_for_me_dva_claim'
        || E'\n' || v_link_exp_dva.token || E'\n' || v_exp_claim_1::text
        || E'\n' || 'false' || E'\n' || v_issued_at,
        v_secret, 'sha256'
      ), 'hex'
    );
    v_exp_claim_proof := jsonb_build_object(
      'version', 'pay-for-me-dva-claim:v1',
      'scope', 'pay_for_me_dva_claim',
      'token', v_link_exp_dva.token,
      'claim_id', v_exp_claim_1::text,
      'release', false,
      'issued_at', v_issued_at,
      'signature', v_exp_claim_sig
    );
    SELECT * INTO v_exp_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_exp_dva.token, v_exp_claim_1, false, v_exp_claim_proof
    );
    IF v_exp_claim_res.status <> 'ineligible' THEN
      RAISE EXCEPTION 'Expected fresh post-expiry DVA claim to be ineligible, got %', v_exp_claim_res.status;
    END IF;

    -- Now simulate a pre-expiry indeterminate fence that crossed expires_at:
    UPDATE public.pay_for_me_links
    SET
      dva_provisioning_started_at = now() - interval '5 minutes',
      dva_provisioning_claim_id = v_exp_claim_1,
      dva_provisioning_customer_code = 'CUS_exp_recovery_001',
      dva_provisioning_payer_email = 'recovery@pfm.test',
      dva_provisioning_indeterminate = true
    WHERE order_id = v_order_exp_dva_id;

    SELECT * INTO v_exp_ctx
    FROM public.get_pay_for_me_payment_context(
      v_slug,
      v_link_exp_dva.token,
      jsonb_build_object(
        'version', 'pay-for-me-context:v1',
        'scope', 'pay_for_me_payment_context',
        'issued_at', v_issued_at,
        'signature', encode(
          extensions.hmac(
            'pay-for-me-context:v1' || E'\n' || 'pay_for_me_payment_context'
            || E'\n' || v_slug || E'\n' || v_link_exp_dva.token || E'\n' || v_issued_at,
            v_secret, 'sha256'
          ), 'hex'
        )
      )
    );
    IF NOT v_exp_ctx.is_expired OR NOT v_exp_ctx.has_dva_provisioning_fence THEN
      RAISE EXCEPTION 'Expected expired context to expose has_dva_provisioning_fence = true';
    END IF;

    v_exp_claim_sig := encode(
      extensions.hmac(
        'pay-for-me-dva-claim:v1' || E'\n' || 'pay_for_me_dva_claim'
        || E'\n' || v_link_exp_dva.token || E'\n' || v_exp_claim_2::text
        || E'\n' || 'false' || E'\n' || v_issued_at,
        v_secret, 'sha256'
      ), 'hex'
    );
    v_exp_claim_proof := jsonb_build_object(
      'version', 'pay-for-me-dva-claim:v1',
      'scope', 'pay_for_me_dva_claim',
      'token', v_link_exp_dva.token,
      'claim_id', v_exp_claim_2::text,
      'release', false,
      'issued_at', v_issued_at,
      'signature', v_exp_claim_sig
    );
    SELECT * INTO v_exp_claim_res
    FROM public.claim_pay_for_me_dva_provisioning(
      v_slug, v_link_exp_dva.token, v_exp_claim_2, false, v_exp_claim_proof
    );
    IF v_exp_claim_res.status <> 'indeterminate'
       OR v_exp_claim_res.customer_code IS DISTINCT FROM 'CUS_exp_recovery_001' THEN
      RAISE EXCEPTION 'Expected post-expiry fenced DVA claim to return indeterminate for reconciliation, got % (%)',
        v_exp_claim_res.status, v_exp_claim_res.customer_code;
    END IF;

    v_exp_dva_sig := encode(
      extensions.hmac(
        'paystack-dva-reservation:v1' || E'\n' || 'paystack_dva_reservation'
        || E'\n' || v_order_exp_dva_id::text || E'\n' || 'recovery@pfm.test'
        || E'\n' || '9988001122' || E'\n' || 'Wema Bank'
        || E'\n' || 'PFM Test / Recovery' || E'\n' || v_assigned_at_text
        || E'\n' || v_expires_at_text || E'\n' || v_issued_at,
        v_secret, 'sha256'
      ), 'hex'
    );
    v_exp_dva_proof := jsonb_build_object(
      'version', 'paystack-dva-reservation:v1',
      'scope', 'paystack_dva_reservation',
      'order_id', v_order_exp_dva_id::text,
      'customer_email', 'recovery@pfm.test',
      'account_number', '9988001122',
      'bank_name', 'Wema Bank',
      'account_name', 'PFM Test / Recovery',
      'assigned_at', v_assigned_at_text,
      'expires_at', v_expires_at_text,
      'issued_at', v_issued_at,
      'signature', v_exp_dva_sig
    );
    v_exp_dva_status := public.reserve_pay_for_me_paystack_dva(
      v_slug, v_link_exp_dva.token, 'recovery@pfm.test', '9988001122', 'Wema Bank',
      'PFM Test / Recovery', v_assigned_at, v_expires_at, v_exp_dva_proof
    );
    IF v_exp_dva_status <> 'inserted' THEN
      RAISE EXCEPTION 'Expected post-expiry fenced DVA reservation to persist account, got %', v_exp_dva_status;
    END IF;

    SELECT * INTO v_exp_ctx
    FROM public.get_pay_for_me_payment_context(
      v_slug,
      v_link_exp_dva.token,
      jsonb_build_object(
        'version', 'pay-for-me-context:v1',
        'scope', 'pay_for_me_payment_context',
        'issued_at', v_issued_at,
        'signature', encode(
          extensions.hmac(
            'pay-for-me-context:v1' || E'\n' || 'pay_for_me_payment_context'
            || E'\n' || v_slug || E'\n' || v_link_exp_dva.token || E'\n' || v_issued_at,
            v_secret, 'sha256'
          ), 'hex'
        )
      )
    );
    IF v_exp_ctx.has_dva_provisioning_fence OR v_exp_ctx.existing_dva->>'account_number' <> '9988001122' THEN
      RAISE EXCEPTION 'Expected post-expiry DVA recovery to clear fence and expose existing_dva';
    END IF;
  END;

  -- Regression 1: create_pay_for_me_payment_transaction MUST reject final
  -- persistence for an already-retired ('failed'/'abandoned') reference so a
  -- slow initializer cannot return a live checkout URL after retirement.
  DECLARE
    v_retired_order_id uuid := 'c9000000-0000-4000-8000-0000000000a1';
    v_retired_tracking text := 'trk_pfm_retired_0000000000000a1';
    v_retired_link record;
    v_retired_ref text := 'BAC-PFM-RETIRED-FENCE-001';
    v_retired_tx_sig text;
    v_retired_tx_proof jsonb;
    v_retired_fail_sig text;
    v_retired_fail_proof jsonb;
  BEGIN
    INSERT INTO public.orders (
      id, merchant_id, customer_id, order_number, customer_name, customer_email,
      customer_phone, subtotal, total, currency, payment_method, payment_status,
      shipping_status, tracking_token
    ) VALUES (
      v_retired_order_id, v_merchant_id, v_requester_customer_id,
      'ORD-PFM-RETIRED', 'Bassey Okon', 'requester@pfm.test', '+2348011112222',
      50000, 50000, 'NGN', 'payforme', 'unpaid', 'pending', v_retired_tracking
    );

    SELECT * INTO v_retired_link
    FROM public.create_storefront_pay_for_me_link(
      v_retired_order_id, v_merchant_id, v_retired_tracking, 'FenceFriend', NULL, NULL
    );

    v_retired_tx_sig := encode(
      extensions.hmac(
        'pay-for-me-tx:v1' || E'\n' || 'pay_for_me_tx'
        || E'\n' || v_retired_order_id::text || E'\n' || v_merchant_id::text
        || E'\n' || 'paystack' || E'\n' || v_retired_ref
        || E'\n' || '50000.00' || E'\n' || 'NGN'
        || E'\n' || '1000.00' || E'\n' || '49000.00'
        || E'\n' || '' || E'\n' || ''
        || E'\n' || v_issued_at,
        v_secret, 'sha256'
      ), 'hex'
    );
    v_retired_tx_proof := jsonb_build_object(
      'version', 'pay-for-me-tx:v1',
      'scope', 'pay_for_me_tx',
      'order_id', v_retired_order_id::text,
      'merchant_id', v_merchant_id::text,
      'gateway', 'paystack',
      'reference', v_retired_ref,
      'amount', '50000.00',
      'currency', 'NGN',
      'platform_fee', '1000.00',
      'merchant_amount', '49000.00',
      'expected_session_amount', '',
      'expected_session_currency', '',
      'issued_at', v_issued_at,
      'signature', v_retired_tx_sig
    );

    PERFORM public.create_pay_for_me_payment_transaction(
      v_slug, v_retired_link.token, 50000, 'NGN', 'paystack', v_retired_ref,
      1000, 49000, 'fence@pfm.test', 'Fence Friend', NULL, '{}'::jsonb, v_retired_tx_proof
    );

    v_retired_fail_sig := encode(
      extensions.hmac(
        'pay-for-me-fail:v1' || E'\n' || 'pay_for_me_fail'
        || E'\n' || v_retired_link.token || E'\n' || v_retired_ref
        || E'\n' || 'abandoned' || E'\n' || v_issued_at,
        v_secret, 'sha256'
      ), 'hex'
    );
    v_retired_fail_proof := jsonb_build_object(
      'version', 'pay-for-me-fail:v1',
      'scope', 'pay_for_me_fail',
      'token', v_retired_link.token,
      'gateway_reference', v_retired_ref,
      'terminal_status', 'abandoned',
      'issued_at', v_issued_at,
      'signature', v_retired_fail_sig
    );

    IF NOT public.mark_pay_for_me_payment_failed(
      v_retired_link.token, v_retired_ref, 'abandoned', v_retired_fail_proof
    ) THEN
      RAISE EXCEPTION 'Expected mark_pay_for_me_payment_failed to retire reserved attempt';
    END IF;

    BEGIN
      PERFORM public.create_pay_for_me_payment_transaction(
        v_slug, v_retired_link.token, 50000, 'NGN', 'paystack', v_retired_ref,
        1000, 49000, 'fence@pfm.test', 'Fence Friend', NULL,
        jsonb_build_object('pay_for_me_authorization_url', 'https://checkout.paystack.com/late'),
        v_retired_tx_proof
      );
      RAISE EXCEPTION 'create_pay_for_me_payment_transaction returned retired transaction instead of fencing';
    EXCEPTION WHEN others THEN
      IF SQLERRM <> 'payment_attempt_in_progress' THEN RAISE; END IF;
    END;
  END;

  -- Regression 2: private.create_storefront_order_with_savings defers the
  -- pre-redemption Pay-for-Me rail guard so savings-adjusted orders within
  -- Credit Direct limits succeed while still rejecting out-of-range net totals.
  DECLARE
    v_savings_fn_def text;
    v_cd_only_order_id uuid := 'c9000000-0000-4000-8000-0000000000a2';
    v_cd_only_tracking text := 'trk_pfm_cdsave_00000000000000a2';
  BEGIN
    SELECT pg_catalog.pg_get_functiondef(p.oid)
    INTO v_savings_fn_def
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private'
      AND p.proname = 'create_storefront_order_with_savings'
    LIMIT 1;

    IF v_savings_fn_def IS NULL
       OR strpos(v_savings_fn_def, 'baci.pay_for_me_defer_rail_guard') = 0
       OR strpos(v_savings_fn_def, 'assert_pay_for_me_order_has_eligible_rail') = 0 THEN
      RAISE EXCEPTION 'private.create_storefront_order_with_savings missing deferred Pay-for-Me rail guard patch';
    END IF;

    UPDATE public.merchant_feature_settings
    SET
      paystack_enabled = false,
      korapay_enabled = false,
      wallet_paystack_dva_enabled = false,
      juicyway_enabled = false,
      oxygen_enabled = false,
      credit_direct_enabled = true,
      credit_direct_min_amount = 10000,
      credit_direct_max_amount = 100000
    WHERE merchant_id = v_merchant_id;

    -- Deferred insert of 120k order (above 100k Credit Direct max) succeeds
    -- while baci.pay_for_me_defer_rail_guard = 'on', then fails post-insert
    -- assertion until net payable drops within 100k.
    PERFORM pg_catalog.set_config('baci.pay_for_me_defer_rail_guard', 'on', true);
    INSERT INTO public.orders (
      id, merchant_id, customer_id, order_number, customer_name, customer_email,
      customer_phone, subtotal, total, currency, payment_method, payment_status,
      shipping_status, tracking_token
    ) VALUES (
      v_cd_only_order_id, v_merchant_id, v_requester_customer_id,
      'ORD-PFM-CDSAVE', 'Bassey Okon', 'requester@pfm.test', '+2348011112222',
      120000, 120000, 'NGN', 'payforme', 'unpaid', 'pending', v_cd_only_tracking
    );
    PERFORM pg_catalog.set_config('baci.pay_for_me_defer_rail_guard', '', true);

    BEGIN
      PERFORM private.assert_pay_for_me_order_has_eligible_rail(v_cd_only_order_id, true);
      RAISE EXCEPTION 'Expected 120k order above 100k Credit Direct max to fail rail assertion';
    EXCEPTION WHEN invalid_parameter_value THEN
      IF SQLERRM <> 'pay_for_me_no_available_rail' THEN RAISE; END IF;
    END;

    -- Reducing net payable to 90k (within 100k max) passes assertion.
    UPDATE public.orders
    SET amount_paid = 30000
    WHERE id = v_cd_only_order_id;
    PERFORM private.assert_pay_for_me_order_has_eligible_rail(v_cd_only_order_id, true);
  END;

  -- Regression 3: record_pay_for_me_credit_direct_client_completion rejects
  -- mismatched session_id even with valid server proof, and authenticated
  -- table SELECT grants exclude payer_email / internal columns.
  BEGIN
    PERFORM public.record_pay_for_me_credit_direct_client_completion(
      v_slug,
      v_link_cd.token,
      'cd_tx_forged_1',
      'forged_session_id',
      jsonb_build_object(
        'version', 'pay-for-me-cd-complete:v1',
        'scope', 'pay_for_me_credit_direct_client_completion',
        'issued_at', v_issued_at,
        'signature', encode(
          extensions.hmac(
            'pay-for-me-cd-complete:v1' || E'\n' || 'pay_for_me_credit_direct_client_completion'
            || E'\n' || v_slug || E'\n' || v_link_cd.token
            || E'\n' || 'cd_tx_forged_1' || E'\n' || 'forged_session_id'
            || E'\n' || v_issued_at,
            v_secret, 'sha256'
          ), 'hex'
        )
      )
    );
    RAISE EXCEPTION 'record_pay_for_me_credit_direct_client_completion accepted mismatched session_id';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'reference_mismatch' THEN RAISE; END IF;
  END;

  IF pg_catalog.has_column_privilege('authenticated', 'public.pay_for_me_links', 'payer_email', 'SELECT')
     OR pg_catalog.has_column_privilege('authenticated', 'public.pay_for_me_links', 'credit_direct_payer_email', 'SELECT')
     OR pg_catalog.has_column_privilege('authenticated', 'public.pay_for_me_links', 'dva_provisioning_payer_email', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated role should not have SELECT privilege on pay_for_me_links payer email columns';
  END IF;
END $$;

ROLLBACK;
