-- ============================================================================
-- Merchant Agent Phase 2: Database-level Security, Atomicity, Spend & Outbox
-- Rollback-only Postgres Regression Suite
-- ============================================================================

BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'a1b20000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES
  ('a1b20000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'phase2-owner@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('a1b20000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'phase2-staff@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('a1b20000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'phase2-other@example.test', 'test', now(), now(), now(), '{}', '{}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('a1b20000-0000-4000-8000-000000000002', 'a1b20000-0000-4000-8000-000000000001', 'phase2-merchant@example.test', 'Phase 2 Gateway Store', 'phase2-gateway-store')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.staff_members (merchant_id, user_id, email, name, role, permissions, status)
VALUES ('a1b20000-0000-4000-8000-000000000002', 'a1b20000-0000-4000-8000-000000000008', 'phase2-staff@example.test', 'Phase 2 Staff', 'manager', '{"orders":{"edit":true,"view":true}}'::jsonb, 'active');

DO $$
DECLARE
  v_secret text := 'phase2_sql_test_secret_0123456789abcdef0123456789abcdef';
  v_owner_id uuid := 'a1b20000-0000-4000-8000-000000000001';
  v_staff_id uuid := 'a1b20000-0000-4000-8000-000000000008';
  v_other_user_id uuid := 'a1b20000-0000-4000-8000-000000000009';
  v_approval_status text;
  v_stored_lease uuid;
  v_merchant_id uuid := 'a1b20000-0000-4000-8000-000000000002';
  v_approval_id uuid := 'a1b20000-0000-4000-8000-000000000020';
  v_stale_lease_token uuid := 'a1b20000-0000-4000-8000-000000000099';
  v_lease_token uuid;
  v_res jsonb;
  v_res_id uuid;
  v_proof jsonb;
  v_payload jsonb;
  v_payload_hash text;
  v_canonical text;
  v_sig text;
  v_proof_id uuid;
  v_issued_at text;
  v_outbox_count integer;
  v_spent bigint;
BEGIN
  INSERT INTO private.merchant_agent_server_secrets (secret_name, secret)
  VALUES ('current', v_secret)
  ON CONFLICT (secret_name) DO UPDATE SET secret = EXCLUDED.secret, expires_at = NULL;

  PERFORM pg_catalog.set_config(
    'request.jwt.claims',
    json_build_object('sub', v_owner_id::text, 'role', 'authenticated')::text,
    true
  );

  -- 1. Pilot kill-switch blocks spend reservation when merchant is not in pilot table
  BEGIN
    PERFORM public.reserve_merchant_agent_spend(v_merchant_id, 'inference', NULL, 1000, NULL, false, NULL);
    RAISE EXCEPTION 'Expected merchant_agent_pilot_disabled';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'merchant_agent_pilot_disabled' THEN
      RAISE EXCEPTION 'Unexpected error for pilot kill-switch: %', SQLERRM;
    END IF;
  END;

  INSERT INTO private.merchant_agent_pilot_merchants (merchant_id, enabled)
  VALUES (v_merchant_id, true)
  ON CONFLICT (merchant_id) DO UPDATE SET enabled = true;

  -- 2. Missing/forged server proof rejected
  BEGIN
    PERFORM public.reserve_merchant_agent_spend(v_merchant_id, 'inference', NULL, 1000, NULL, false, NULL);
    RAISE EXCEPTION 'Expected invalid_server_proof';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'invalid_server_proof' THEN
      RAISE EXCEPTION 'Unexpected error for missing proof: %', SQLERRM;
    END IF;
  END;

  -- 3. Valid proof reserves spend (1000 micros), raises actual_exceeds_reserved on over-reconcile,
  --    and charges late reconciliation even after an expiry sweep
  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'byok_verified', false,
    'capability_id', 'proposePaymentReminder',
    'checkpoint', 'capability',
    'estimated_micros', 1000,
    'idempotency_key', 'idem-p2-1',
    'merchant_id', v_merchant_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_reserve_spend' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_reserve_spend', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );

  v_res := public.reserve_merchant_agent_spend(
    v_merchant_id, 'capability', 'proposePaymentReminder', 1000, 'idem-p2-1', false, v_proof
  );
  IF (v_res->>'allowed')::boolean IS NOT TRUE OR (v_res->>'reserved_micros')::bigint <> 1000 THEN
    RAISE EXCEPTION 'Expected allowed reservation of 1000 micros, got: %', v_res;
  END IF;
  v_res_id := (v_res->>'reservation_id')::uuid;

  -- Over-reconciliation raises actual_exceeds_reserved
  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'actual_micros', 1500, 'merchant_id', v_merchant_id, 'release', false, 'reservation_id', v_res_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_reconcile_spend' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_reconcile_spend', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  BEGIN
    PERFORM public.reconcile_merchant_agent_spend(v_merchant_id, v_res_id, 1500, false, v_proof);
    RAISE EXCEPTION 'Expected actual_exceeds_reserved exception';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'actual_exceeds_reserved' THEN
      RAISE EXCEPTION 'Expected actual_exceeds_reserved, got: %', SQLERRM;
    END IF;
  END;

  -- Late reconciliation after expiry sweep still charges 600 micros
  UPDATE private.merchant_agent_spend_reservations
  SET status = 'released', actual_micros = 0, reconciled_at = now()
  WHERE id = v_res_id;
  UPDATE private.merchant_agent_spend_policies
  SET monthly_reserved_micros = 0
  WHERE merchant_id = v_merchant_id;

  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'actual_micros', 600, 'merchant_id', v_merchant_id, 'release', false, 'reservation_id', v_res_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_reconcile_spend' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_reconcile_spend', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.reconcile_merchant_agent_spend(v_merchant_id, v_res_id, 600, false, v_proof);
  IF (v_res->>'late_reconciliation')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected late_reconciliation=true, got: %', v_res;
  END IF;
  SELECT monthly_spent_micros INTO v_spent FROM private.merchant_agent_spend_policies WHERE merchant_id = v_merchant_id;
  IF v_spent <> 600 THEN
    RAISE EXCEPTION 'Expected monthly_spent_micros=600, got: %', v_spent;
  END IF;

  -- 4. merchant_funded returns byok_required without BYOK and reserves 0 with byok_verified=true
  UPDATE private.merchant_agent_spend_policies
  SET billing_policy = 'merchant_funded'
  WHERE merchant_id = v_merchant_id;

  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'byok_verified', false, 'capability_id', 'proposePaymentReminder',
    'checkpoint', 'capability', 'estimated_micros', 500,
    'idempotency_key', 'idem-byok-fail', 'merchant_id', v_merchant_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_reserve_spend' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_reserve_spend', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.reserve_merchant_agent_spend(
    v_merchant_id, 'capability', 'proposePaymentReminder', 500, 'idem-byok-fail', false, v_proof
  );
  IF (v_res->>'allowed')::boolean IS NOT FALSE OR v_res->>'reason' <> 'byok_required' THEN
    RAISE EXCEPTION 'Expected byok_required, got: %', v_res;
  END IF;

  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'byok_verified', true, 'capability_id', 'proposePaymentReminder',
    'checkpoint', 'capability', 'estimated_micros', 500,
    'idempotency_key', 'idem-byok-ok', 'merchant_id', v_merchant_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_reserve_spend' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_reserve_spend', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.reserve_merchant_agent_spend(
    v_merchant_id, 'capability', 'proposePaymentReminder', 500, 'idem-byok-ok', true, v_proof
  );
  IF (v_res->>'allowed')::boolean IS NOT TRUE OR (v_res->>'reserved_micros')::bigint <> 0 THEN
    RAISE EXCEPTION 'Expected BYOK reservation of 0 micros, got: %', v_res;
  END IF;

  -- 5. Stale executing lease auto-recovery, fencing-token rejection of stale executor, and atomic finalize+outbox
  INSERT INTO private.merchant_agent_approvals (
    id, merchant_id, user_id, tool_name, capability_version,
    args_json, args_hash, expected_state_json, displayed_diff_json,
    status, expires_at, executing_lease_expires_at, executing_lease_token
  ) VALUES (
    v_approval_id, v_merchant_id, v_owner_id, 'sendPaymentReminder', 1,
    '{"orderId":"ord-1"}'::jsonb, 'hash-ord-1', '{"status":"unpaid"}'::jsonb, '[]'::jsonb,
    'executing', now() + interval '10 minutes', now() - interval '1 minute', v_stale_lease_token
  );

  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'approval_id', v_approval_id, 'capability_id', 'proposePaymentReminder',
    'expected_args_hash', 'hash-ord-1', 'expected_version', 1, 'merchant_id', v_merchant_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_claim_approval' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_claim_approval', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.claim_merchant_agent_approval_for_gateway(
    v_merchant_id, v_approval_id, 'proposePaymentReminder', 1, 'hash-ord-1', v_proof
  );
  IF (v_res->>'claimed')::boolean IS NOT TRUE OR NULLIF(v_res->>'lease_token', '') IS NULL THEN
    RAISE EXCEPTION 'Expected stale lease recovery claim=true with lease_token, got: %', v_res;
  END IF;
  v_lease_token := (v_res->>'lease_token')::uuid;

  -- Stale executor with old lease token CANNOT finalize
  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'approval_id', v_approval_id, 'lease_token', v_stale_lease_token,
    'merchant_id', v_merchant_id, 'outbox', NULL, 'outcome', 'consumed'
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_finalize_approval' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_finalize_approval', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.finalize_merchant_agent_approval_for_gateway(
    v_merchant_id, v_approval_id, 'consumed', v_stale_lease_token, NULL, v_proof
  );
  IF (v_res->>'finalized')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Stale lease token must be rejected on finalize, got: %', v_res;
  END IF;

  -- Mismatched outbox capability (changePayoutBank event on a sendPaymentReminder approval) must raise outbox_approval_mismatch
  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'approval_id', v_approval_id,
    'lease_token', v_lease_token,
    'merchant_id', v_merchant_id,
    'outbox', jsonb_build_object(
      'aggregate_id', 'bank-1', 'aggregate_type', 'merchant', 'branch_id', NULL,
      'capability_id', 'changePayoutBank', 'capability_version', 1,
      'event_type', 'finance.payout_bank.changed', 'event_version', 1,
      'payload', '{}'::jsonb, 'surface', 'admin_interactive'
    ),
    'outcome', 'consumed'
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_finalize_approval' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_finalize_approval', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  BEGIN
    PERFORM public.finalize_merchant_agent_approval_for_gateway(
      v_merchant_id, v_approval_id, 'consumed', v_lease_token, v_payload->'outbox', v_proof
    );
    RAISE EXCEPTION 'Expected outbox_approval_mismatch';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'outbox_approval_mismatch' THEN
      RAISE EXCEPTION 'Expected outbox_approval_mismatch, got: %', SQLERRM;
    END IF;
  END;

  -- Consuming an approval with NULL outbox must raise outbox_required_for_consumed
  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'approval_id', v_approval_id, 'lease_token', v_lease_token,
    'merchant_id', v_merchant_id, 'outbox', NULL, 'outcome', 'consumed'
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_finalize_approval' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_finalize_approval', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  BEGIN
    PERFORM public.finalize_merchant_agent_approval_for_gateway(
      v_merchant_id, v_approval_id, 'consumed', v_lease_token, NULL, v_proof
    );
    RAISE EXCEPTION 'Expected outbox_required_for_consumed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'outbox_required_for_consumed' THEN
      RAISE EXCEPTION 'Expected outbox_required_for_consumed, got: %', SQLERRM;
    END IF;
  END;

  -- Active executor with fresh lease token atomically finalizes consumed + outbox
  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'approval_id', v_approval_id,
    'lease_token', v_lease_token,
    'merchant_id', v_merchant_id,
    'outbox', jsonb_build_object(
      'aggregate_id', 'ord-1', 'aggregate_type', 'order', 'branch_id', NULL,
      'capability_id', 'proposePaymentReminder', 'capability_version', 1,
      'event_type', 'merchant_agent.approval.proposed', 'event_version', 1,
      'payload', '{"orderId":"ord-1"}'::jsonb, 'surface', 'admin_assistant'
    ),
    'outcome', 'consumed'
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_finalize_approval' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_finalize_approval', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.finalize_merchant_agent_approval_for_gateway(
    v_merchant_id, v_approval_id, 'consumed', v_lease_token, v_payload->'outbox', v_proof
  );
  IF (v_res->>'finalized')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected atomic finalize=true, got: %', v_res;
  END IF;

  -- Verify approval row is actually marked consumed with lease token cleared
  SELECT status, executing_lease_token INTO v_approval_status, v_stored_lease
  FROM private.merchant_agent_approvals
  WHERE id = v_approval_id;
  IF v_approval_status <> 'consumed' OR v_stored_lease IS NOT NULL THEN
    RAISE EXCEPTION 'Expected consumed status with NULL lease token, got status=% token=%', v_approval_status, v_stored_lease;
  END IF;

  -- Expired lease (without re-claim) must reject consumed finalization with lease_or_approval_expired
  UPDATE private.merchant_agent_approvals
  SET status = 'executing',
      executing_lease_token = v_lease_token,
      executing_lease_expires_at = now() - interval '1 second'
  WHERE id = v_approval_id;
  v_res := public.finalize_merchant_agent_approval_for_gateway(
    v_merchant_id, v_approval_id, 'consumed', v_lease_token, v_payload->'outbox', v_proof
  );
  IF (v_res->>'finalized')::boolean IS NOT FALSE OR v_res->>'reason' <> 'lease_or_approval_expired' THEN
    RAISE EXCEPTION 'Expected lease_or_approval_expired on expired lease without re-claim, got: %', v_res;
  END IF;
  UPDATE private.merchant_agent_approvals
  SET status = 'consumed', executing_lease_expires_at = NULL, executing_lease_token = NULL
  WHERE id = v_approval_id;

  SELECT COUNT(*) INTO v_outbox_count
  FROM private.merchant_agent_domain_outbox
  WHERE merchant_id = v_merchant_id AND aggregate_id = 'ord-1'
    AND event_type = 'merchant_agent.approval.proposed';
  IF v_outbox_count <> 1 THEN
    RAISE EXCEPTION 'Expected 1 outbox row, got: %', v_outbox_count;
  END IF;

  -- 6. Month rollover preserves still-active in-flight reserved micros
  UPDATE private.merchant_agent_spend_policies
  SET billing_policy = 'baci_funded',
      period_start = (date_trunc('month', now()) - interval '1 month')::date,
      monthly_spent_micros = 999999
  WHERE merchant_id = v_merchant_id;

  INSERT INTO private.merchant_agent_spend_reservations (
    merchant_id, user_id, checkpoint, capability_id, reserved_micros, status, expires_at
  ) VALUES (
    v_merchant_id, v_owner_id, 'capability', 'proposePaymentReminder', 750, 'reserved', now() + interval '10 minutes'
  );

  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'byok_verified', false, 'capability_id', 'proposePaymentReminder',
    'checkpoint', 'capability', 'estimated_micros', 250,
    'idempotency_key', 'idem-rollover-1', 'merchant_id', v_merchant_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_reserve_spend' || E'\n' || v_merchant_id::text || E'\n'
    || v_owner_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_reserve_spend', 'merchant_id', v_merchant_id,
    'user_id', v_owner_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.reserve_merchant_agent_spend(
    v_merchant_id, 'capability', 'proposePaymentReminder', 250, 'idem-rollover-1', false, v_proof
  );
  SELECT monthly_reserved_micros INTO v_spent FROM private.merchant_agent_spend_policies WHERE merchant_id = v_merchant_id;
  IF v_spent <> 1000 THEN
    RAISE EXCEPTION 'Expected monthly_reserved_micros=1000 (750 carried + 250 new) across rollover, got: %', v_spent;
  END IF;

  -- 7. Cross-user approval isolation:
  -- 7a. Authorized staff member on same merchant with valid claim proof cannot claim owner's approval (not_found)
  UPDATE private.merchant_agent_approvals
  SET status = 'pending', executing_lease_expires_at = NULL, executing_lease_token = NULL
  WHERE id = v_approval_id;

  PERFORM pg_catalog.set_config(
    'request.jwt.claims',
    json_build_object('sub', v_staff_id::text, 'role', 'authenticated')::text,
    true
  );
  v_proof_id := gen_random_uuid();
  v_issued_at := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload := jsonb_build_object(
    'approval_id', v_approval_id, 'capability_id', 'proposePaymentReminder',
    'expected_args_hash', 'hash-ord-1', 'expected_version', 1, 'merchant_id', v_merchant_id
  );
  v_payload_hash := private.merchant_agent_payload_hash(v_payload);
  v_canonical := 'merchant-agent-rpc-proof:v1' || E'\n' || 'merchant_agent_phase1' || E'\n'
    || 'gateway_claim_approval' || E'\n' || v_merchant_id::text || E'\n'
    || v_staff_id::text || E'\n' || v_issued_at || E'\n' || v_payload_hash;
  v_sig := encode(extensions.hmac(v_canonical, v_secret, 'sha256'), 'hex');
  v_proof := jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1', 'scope', 'merchant_agent_phase1',
    'action', 'gateway_claim_approval', 'merchant_id', v_merchant_id,
    'user_id', v_staff_id, 'proof_id', v_proof_id, 'issued_at', v_issued_at,
    'payload_hash', v_payload_hash, 'signature', v_sig
  );
  v_res := public.claim_merchant_agent_approval_for_gateway(
    v_merchant_id, v_approval_id, 'proposePaymentReminder', 1, 'hash-ord-1', v_proof
  );
  IF (v_res->>'claimed')::boolean IS NOT FALSE OR v_res->>'reason' <> 'not_found' THEN
    RAISE EXCEPTION 'Authorized staff member must get not_found for another user approval, got: %', v_res;
  END IF;

  -- 7b. Nonmember raises insufficient_privilege
  PERFORM pg_catalog.set_config(
    'request.jwt.claims',
    json_build_object('sub', v_other_user_id::text, 'role', 'authenticated')::text,
    true
  );
  BEGIN
    PERFORM public.claim_merchant_agent_approval_for_gateway(
      v_merchant_id, v_approval_id, 'proposePaymentReminder', 1, 'hash-ord-1', v_proof
    );
    RAISE EXCEPTION 'Expected insufficient_privilege for cross-user claim';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'insufficient_privilege' THEN
      RAISE EXCEPTION 'Unexpected error for cross-user claim: %', SQLERRM;
    END IF;
  END;
END;
$$;

ROLLBACK;
