-- ============================================================================
-- Merchant Agent Phase 2: Spend Ledger, Capability Version Binding, and
-- Foundational Transactional Domain Event Outbox
-- ============================================================================

-- 1. Bind pending approvals to capability_version so capability upgrades
--    invalidate unexecuted approvals and require reapproval.
ALTER TABLE private.merchant_agent_approvals
  ADD COLUMN IF NOT EXISTS capability_version integer NOT NULL DEFAULT 1;

-- 2. Per-merchant AI billing & atomic spend policy
CREATE TABLE IF NOT EXISTS private.merchant_agent_spend_policies (
  merchant_id uuid PRIMARY KEY REFERENCES public.merchants(id) ON DELETE CASCADE,
  billing_policy text NOT NULL DEFAULT 'baci_funded'
    CHECK (billing_policy IN ('baci_funded', 'merchant_funded', 'hybrid')),
  monthly_budget_micros bigint NOT NULL DEFAULT 5000000 CHECK (monthly_budget_micros >= 0),
  monthly_spent_micros bigint NOT NULL DEFAULT 0 CHECK (monthly_spent_micros >= 0),
  monthly_reserved_micros bigint NOT NULL DEFAULT 0 CHECK (monthly_reserved_micros >= 0),
  period_start date NOT NULL DEFAULT date_trunc('month', pg_catalog.now())::date,
  emergency_disabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE private.merchant_agent_spend_policies ENABLE ROW LEVEL SECURITY;

-- 3. Atomic spend reservations (Checkpoint 1 inference + Checkpoint 2 capability)
CREATE TABLE IF NOT EXISTS private.merchant_agent_spend_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  checkpoint text NOT NULL CHECK (checkpoint IN ('inference', 'capability')),
  capability_id text,
  idempotency_key text,
  reserved_micros bigint NOT NULL CHECK (reserved_micros >= 0),
  actual_micros bigint CHECK (actual_micros IS NULL OR actual_micros >= 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'reconciled', 'released')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  reconciled_at timestamptz
);
ALTER TABLE private.merchant_agent_spend_reservations ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_merchant_agent_spend_res_merchant_status
  ON private.merchant_agent_spend_reservations (merchant_id, status, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_merchant_agent_spend_res_idem
  ON private.merchant_agent_spend_reservations (merchant_id, user_id, checkpoint, idempotency_key)
  WHERE idempotency_key IS NOT NULL AND status <> 'released';

-- 4. Foundational Transactional Domain Event Outbox
CREATE TABLE IF NOT EXISTS private.merchant_agent_domain_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  event_version integer NOT NULL DEFAULT 1 CHECK (event_version >= 1),
  aggregate_type text NOT NULL,
  aggregate_id text NOT NULL,
  capability_id text NOT NULL,
  capability_version integer NOT NULL DEFAULT 1 CHECK (capability_version >= 1),
  actor_user_id uuid NOT NULL,
  surface text NOT NULL
    CHECK (surface IN ('admin_interactive', 'admin_assistant', 'external_mcp', 'voice_assistant', 'automation')),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'dispatched', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  dispatched_at timestamptz
);
ALTER TABLE private.merchant_agent_domain_outbox ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_merchant_agent_outbox_pending
  ON private.merchant_agent_domain_outbox (status, available_at)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_merchant_agent_outbox_merchant_created
  ON private.merchant_agent_domain_outbox (merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_merchant_agent_outbox_branch
  ON private.merchant_agent_domain_outbox (branch_id)
  WHERE branch_id IS NOT NULL;

-- Helper: verify caller is merchant owner or active staff member
CREATE OR REPLACE FUNCTION private.is_merchant_agent_actor_authorized(
  p_actor uuid,
  p_merchant_id uuid
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.merchants AS m
    WHERE m.id = p_merchant_id
      AND m.user_id = p_actor
  ) OR EXISTS (
    SELECT 1
    FROM public.staff_members AS sm
    WHERE sm.merchant_id = p_merchant_id
      AND sm.user_id = p_actor
      AND sm.status = 'active'
  );
$$;
ALTER FUNCTION private.is_merchant_agent_actor_authorized(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.is_merchant_agent_actor_authorized(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- 5. RPC: Atomic Spend Reservation (Checkpoint 1 inference / Checkpoint 2 capability)
CREATE OR REPLACE FUNCTION public.reserve_merchant_agent_spend(
  p_merchant_id uuid,
  p_checkpoint text,
  p_capability_id text DEFAULT NULL,
  p_estimated_micros bigint DEFAULT 0,
  p_idempotency_key text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_policy private.merchant_agent_spend_policies%ROWTYPE;
  v_month_start date := date_trunc('month', pg_catalog.now())::date;
  v_expired_micros bigint := 0;
  v_existing private.merchant_agent_spend_reservations%ROWTYPE;
  v_new_id uuid;
  v_remaining bigint;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;
  IF p_checkpoint NOT IN ('inference', 'capability') THEN
    RAISE EXCEPTION 'invalid_checkpoint' USING ERRCODE = '22023';
  END IF;
  IF p_estimated_micros < 0 THEN
    RAISE EXCEPTION 'invalid_estimated_micros' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.merchant_agent_spend_policies (merchant_id)
  VALUES (p_merchant_id)
  ON CONFLICT (merchant_id) DO NOTHING;

  SELECT *
  INTO v_policy
  FROM private.merchant_agent_spend_policies
  WHERE merchant_id = p_merchant_id
  FOR UPDATE;

  -- Roll over monthly counters when entering a new calendar month.
  IF v_policy.period_start < v_month_start THEN
    UPDATE private.merchant_agent_spend_policies
    SET monthly_spent_micros = 0,
        monthly_reserved_micros = 0,
        period_start = v_month_start,
        updated_at = pg_catalog.now()
    WHERE merchant_id = p_merchant_id
    RETURNING * INTO v_policy;
  END IF;

  -- Reclaim expired reservations atomically.
  WITH expired AS (
    UPDATE private.merchant_agent_spend_reservations
    SET status = 'released',
        actual_micros = 0,
        reconciled_at = pg_catalog.now()
    WHERE merchant_id = p_merchant_id
      AND status = 'reserved'
      AND expires_at <= pg_catalog.clock_timestamp()
    RETURNING reserved_micros
  )
  SELECT COALESCE(SUM(reserved_micros), 0) INTO v_expired_micros FROM expired;

  IF v_expired_micros > 0 THEN
    UPDATE private.merchant_agent_spend_policies
    SET monthly_reserved_micros = GREATEST(monthly_reserved_micros - v_expired_micros, 0),
        updated_at = pg_catalog.now()
    WHERE merchant_id = p_merchant_id
    RETURNING * INTO v_policy;
  END IF;

  IF v_policy.emergency_disabled IS TRUE THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'billing_policy', v_policy.billing_policy,
      'reason', 'emergency_disabled'
    );
  END IF;

  IF v_policy.billing_policy = 'merchant_funded'
     AND (p_checkpoint = 'inference' OR p_estimated_micros > 0) THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'billing_policy', v_policy.billing_policy,
      'reason', 'byok_required'
    );
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT *
    INTO v_existing
    FROM private.merchant_agent_spend_reservations AS r
    WHERE r.merchant_id = p_merchant_id
      AND r.user_id = v_actor
      AND r.checkpoint = p_checkpoint
      AND r.idempotency_key = p_idempotency_key
      AND r.status <> 'released'
    LIMIT 1;
    IF FOUND THEN
      RETURN pg_catalog.jsonb_build_object(
        'allowed', false,
        'reservation_id', v_existing.id,
        'billing_policy', v_policy.billing_policy,
        'reason', CASE
          WHEN v_existing.status = 'reconciled' THEN 'already_executed'
          ELSE 'in_progress'
        END
      );
    END IF;
  END IF;

  IF v_policy.monthly_spent_micros + v_policy.monthly_reserved_micros + p_estimated_micros > v_policy.monthly_budget_micros THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'billing_policy', v_policy.billing_policy,
      'reason', 'budget_exceeded',
      'remaining_micros', GREATEST(
        v_policy.monthly_budget_micros - v_policy.monthly_spent_micros - v_policy.monthly_reserved_micros,
        0
      )
    );
  END IF;

  INSERT INTO private.merchant_agent_spend_reservations (
    merchant_id,
    user_id,
    checkpoint,
    capability_id,
    idempotency_key,
    reserved_micros,
    expires_at
  )
  VALUES (
    p_merchant_id,
    v_actor,
    p_checkpoint,
    p_capability_id,
    p_idempotency_key,
    p_estimated_micros,
    pg_catalog.clock_timestamp() + interval '15 minutes'
  )
  RETURNING id INTO v_new_id;

  UPDATE private.merchant_agent_spend_policies
  SET monthly_reserved_micros = monthly_reserved_micros + p_estimated_micros,
      updated_at = pg_catalog.now()
  WHERE merchant_id = p_merchant_id
  RETURNING GREATEST(
    monthly_budget_micros - monthly_spent_micros - monthly_reserved_micros,
    0
  ) INTO v_remaining;

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'reservation_id', v_new_id,
    'billing_policy', v_policy.billing_policy,
    'remaining_micros', v_remaining
  );
END;
$$;
ALTER FUNCTION public.reserve_merchant_agent_spend(uuid, text, text, bigint, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reserve_merchant_agent_spend(uuid, text, text, bigint, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_merchant_agent_spend(uuid, text, text, bigint, text)
  TO authenticated;

-- 6. RPC: Reconcile or Release Spend Reservation
CREATE OR REPLACE FUNCTION public.reconcile_merchant_agent_spend(
  p_merchant_id uuid,
  p_reservation_id uuid,
  p_actual_micros bigint DEFAULT 0,
  p_release boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_res private.merchant_agent_spend_reservations%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_merchant_id IS NULL OR p_reservation_id IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF p_actual_micros < 0 THEN
    RAISE EXCEPTION 'invalid_actual_micros' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_res
  FROM private.merchant_agent_spend_reservations
  WHERE id = p_reservation_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('reconciled', false, 'reason', 'not_found');
  END IF;

  IF v_res.status <> 'reserved' THEN
    RETURN pg_catalog.jsonb_build_object('reconciled', true, 'already_finalized', true);
  END IF;

  IF NOT p_release AND p_actual_micros > v_res.reserved_micros THEN
    RAISE EXCEPTION 'actual_exceeds_reserved' USING ERRCODE = '22023';
  END IF;

  UPDATE private.merchant_agent_spend_reservations
  SET status = CASE WHEN p_release THEN 'released' ELSE 'reconciled' END,
      actual_micros = CASE WHEN p_release THEN 0 ELSE p_actual_micros END,
      reconciled_at = pg_catalog.now()
  WHERE id = v_res.id;

  UPDATE private.merchant_agent_spend_policies
  SET monthly_reserved_micros = GREATEST(monthly_reserved_micros - v_res.reserved_micros, 0),
      monthly_spent_micros = monthly_spent_micros + CASE WHEN p_release THEN 0 ELSE p_actual_micros END,
      updated_at = pg_catalog.now()
  WHERE merchant_id = p_merchant_id;

  RETURN pg_catalog.jsonb_build_object('reconciled', true);
END;
$$;
ALTER FUNCTION public.reconcile_merchant_agent_spend(uuid, uuid, bigint, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reconcile_merchant_agent_spend(uuid, uuid, bigint, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_merchant_agent_spend(uuid, uuid, bigint, boolean)
  TO authenticated;

-- 7. RPC: Emit Transactional Domain Outbox Event
CREATE OR REPLACE FUNCTION public.emit_merchant_agent_outbox_event(
  p_merchant_id uuid,
  p_branch_id uuid,
  p_event_type text,
  p_event_version integer,
  p_aggregate_type text,
  p_aggregate_id text,
  p_capability_id text,
  p_capability_version integer,
  p_surface text,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_event_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.branches AS b
    WHERE b.id = p_branch_id
      AND b.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'branch_not_owned' USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.merchant_agent_domain_outbox (
    merchant_id,
    branch_id,
    event_type,
    event_version,
    aggregate_type,
    aggregate_id,
    capability_id,
    capability_version,
    actor_user_id,
    surface,
    payload_json
  )
  VALUES (
    p_merchant_id,
    p_branch_id,
    p_event_type,
    GREATEST(COALESCE(p_event_version, 1), 1),
    p_aggregate_type,
    p_aggregate_id,
    p_capability_id,
    GREATEST(COALESCE(p_capability_version, 1), 1),
    v_actor,
    p_surface,
    COALESCE(p_payload, '{}'::jsonb)
  )
  RETURNING event_id INTO v_event_id;

  RETURN pg_catalog.jsonb_build_object('event_id', v_event_id);
END;
$$;
ALTER FUNCTION public.emit_merchant_agent_outbox_event(uuid, uuid, text, integer, text, text, text, integer, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.emit_merchant_agent_outbox_event(uuid, uuid, text, integer, text, text, text, integer, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.emit_merchant_agent_outbox_event(uuid, uuid, text, integer, text, text, text, integer, text, jsonb)
  TO authenticated;

-- 8. RPC: Server-side approval & capability_version verification for gateway executions
CREATE OR REPLACE FUNCTION public.verify_merchant_agent_approval_for_gateway(
  p_merchant_id uuid,
  p_approval_id uuid,
  p_capability_id text,
  p_expected_version integer
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_row private.merchant_agent_approvals%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_merchant_id IS NULL OR p_approval_id IS NULL OR p_capability_id IS NULL THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_row
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'not_found');
  END IF;
  IF v_row.tool_name IS DISTINCT FROM p_capability_id THEN
    RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'capability_mismatch');
  END IF;
  IF v_row.capability_version IS DISTINCT FROM p_expected_version THEN
    RETURN pg_catalog.jsonb_build_object(
      'valid', false,
      'reason', 'version_mismatch',
      'bound_version', v_row.capability_version
    );
  END IF;
  IF v_row.status <> 'pending' THEN
    RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'invalid_status');
  END IF;
  IF v_row.expires_at <= pg_catalog.clock_timestamp() THEN
    RETURN pg_catalog.jsonb_build_object('valid', false, 'reason', 'expired');
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'valid', true,
    'approval_id', v_row.id,
    'capability_version', v_row.capability_version
  );
END;
$$;
ALTER FUNCTION public.verify_merchant_agent_approval_for_gateway(uuid, uuid, text, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.verify_merchant_agent_approval_for_gateway(uuid, uuid, text, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_merchant_agent_approval_for_gateway(uuid, uuid, text, integer)
  TO authenticated;
