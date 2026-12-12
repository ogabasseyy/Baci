-- ============================================================================
-- Merchant Agent Phase 2: Spend Ledger, Capability Version Binding, Atomic
-- Gateway Approval Claim, and Server-Proof-Gated Domain Event Outbox
-- ============================================================================

-- 1. Bind pending approvals to capability_version so capability upgrades
--    invalidate unexecuted approvals and require reapproval.
ALTER TABLE private.merchant_agent_approvals
  ADD COLUMN IF NOT EXISTS capability_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS executing_lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS executing_lease_token uuid;

-- 2. Per-merchant AI billing & atomic spend policy
CREATE TABLE IF NOT EXISTS private.merchant_agent_spend_policies (
  merchant_id uuid PRIMARY KEY REFERENCES public.merchants(id) ON DELETE CASCADE,
  billing_policy text NOT NULL DEFAULT 'baci_funded'
    CHECK (billing_policy IN ('baci_funded', 'merchant_funded', 'hybrid')),
  monthly_budget_micros bigint NOT NULL DEFAULT 5000000 CHECK (monthly_budget_micros >= 0),
  hybrid_fallback_allowance_micros bigint NOT NULL DEFAULT 0 CHECK (hybrid_fallback_allowance_micros >= 0),
  monthly_spent_micros bigint NOT NULL DEFAULT 0 CHECK (monthly_spent_micros >= 0),
  monthly_reserved_micros bigint NOT NULL DEFAULT 0 CHECK (monthly_reserved_micros >= 0),
  period_start date NOT NULL DEFAULT date_trunc('month', pg_catalog.now())::date,
  emergency_disabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE private.merchant_agent_spend_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.merchant_agent_spend_policies FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_spend_policies
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_spend_policies_deny_all
  ON private.merchant_agent_spend_policies;
CREATE POLICY merchant_agent_spend_policies_deny_all
  ON private.merchant_agent_spend_policies
  FOR ALL USING (false) WITH CHECK (false);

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
    CHECK (status IN ('reserved', 'reconciled', 'released', 'late_reconciled')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  reconciled_at timestamptz
);
ALTER TABLE private.merchant_agent_spend_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.merchant_agent_spend_reservations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_spend_reservations
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_spend_reservations_deny_all
  ON private.merchant_agent_spend_reservations;
CREATE POLICY merchant_agent_spend_reservations_deny_all
  ON private.merchant_agent_spend_reservations
  FOR ALL USING (false) WITH CHECK (false);

CREATE INDEX IF NOT EXISTS idx_merchant_agent_spend_res_merchant_status
  ON private.merchant_agent_spend_reservations (merchant_id, status, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_merchant_agent_spend_res_idem
  ON private.merchant_agent_spend_reservations (merchant_id, checkpoint, COALESCE(capability_id, ''), idempotency_key)
  WHERE idempotency_key IS NOT NULL AND status NOT IN ('released', 'late_reconciled');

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
ALTER TABLE private.merchant_agent_domain_outbox FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_domain_outbox
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_domain_outbox_deny_all
  ON private.merchant_agent_domain_outbox;
CREATE POLICY merchant_agent_domain_outbox_deny_all
  ON private.merchant_agent_domain_outbox
  FOR ALL USING (false) WITH CHECK (false);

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

-- Helper: map canonical Phase 2 capability IDs to legacy Phase 1 approval tool_name
CREATE OR REPLACE FUNCTION private.resolve_merchant_agent_approval_tool_name(
  p_capability_id text
) RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_capability_id
    WHEN 'proposeOrderStatusUpdate' THEN 'updateOrderStatus'
    WHEN 'proposeSelfFulfillOrder' THEN 'selfFulfillOrder'
    WHEN 'proposePaymentReminder' THEN 'sendPaymentReminder'
    WHEN 'proposeProductStockOrPriceAdjustment' THEN 'adjustProductStockOrPrice'
    ELSE p_capability_id
  END;
$$;
ALTER FUNCTION private.resolve_merchant_agent_approval_tool_name(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.resolve_merchant_agent_approval_tool_name(text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Helper: validate declared (capability_id, event_type) pair in SQL
CREATE OR REPLACE FUNCTION private.is_declared_merchant_agent_outbox_event(
  p_capability_id text,
  p_event_type text
) RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT (p_capability_id, p_event_type) IN (
    ('proposeOrderStatusUpdate', 'merchant_agent.approval.proposed'),
    ('proposeSelfFulfillOrder', 'merchant_agent.approval.proposed'),
    ('proposePaymentReminder', 'merchant_agent.approval.proposed'),
    ('proposeProductStockOrPriceAdjustment', 'merchant_agent.approval.proposed'),
    ('approveRefund', 'finance.refund.approved'),
    ('changePayoutBank', 'finance.payout_bank.changed'),
    ('grantStaffPermissions', 'settings.staff_permissions.updated')
  );
$$;
ALTER FUNCTION private.is_declared_merchant_agent_outbox_event(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.is_declared_merchant_agent_outbox_event(text, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- 5. RPC: Atomic Spend Reservation (Checkpoint 1 inference / Checkpoint 2 capability)
CREATE OR REPLACE FUNCTION public.reserve_merchant_agent_spend(
  p_merchant_id uuid,
  p_checkpoint text,
  p_capability_id text DEFAULT NULL,
  p_estimated_micros bigint DEFAULT 0,
  p_idempotency_key text DEFAULT NULL,
  p_byok_verified boolean DEFAULT false,
  p_server_proof jsonb DEFAULT NULL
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
  v_debit_micros bigint;
  v_effective_cap bigint;
  v_new_id uuid;
  v_remaining bigint;
  v_proof_hash text;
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
  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  -- Unconditional HMAC server proof prevents direct authenticated PostgREST
  -- callers from exhausting merchant budgets or poisoning idempotency keys.
  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'byok_verified', COALESCE(p_byok_verified, false),
      'capability_id', p_capability_id,
      'checkpoint', p_checkpoint,
      'estimated_micros', p_estimated_micros,
      'idempotency_key', p_idempotency_key,
      'merchant_id', p_merchant_id
    )
  );
  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'gateway_reserve_spend',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.merchant_agent_spend_policies (merchant_id)
  VALUES (p_merchant_id)
  ON CONFLICT (merchant_id) DO NOTHING;

  SELECT *
  INTO v_policy
  FROM private.merchant_agent_spend_policies
  WHERE merchant_id = p_merchant_id
  FOR UPDATE;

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

  IF v_policy.period_start < v_month_start THEN
    -- Preserve still-active in-flight reservations across month rollover so budget cannot be double-booked.
    UPDATE private.merchant_agent_spend_policies
    SET monthly_spent_micros = 0,
        monthly_reserved_micros = COALESCE(
          (
            SELECT SUM(r.reserved_micros)
            FROM private.merchant_agent_spend_reservations AS r
            WHERE r.merchant_id = p_merchant_id
              AND r.status = 'reserved'
          ),
          0
        ),
        period_start = v_month_start,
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

  -- Enforce merchant_funded fail-closed (zero platform spend unless BYOK verified)
  -- and hybrid fallback allowance cap.
  IF v_policy.billing_policy = 'merchant_funded' THEN
    IF p_byok_verified IS NOT TRUE AND (p_checkpoint = 'inference' OR p_estimated_micros > 0) THEN
      RETURN pg_catalog.jsonb_build_object(
        'allowed', false,
        'billing_policy', v_policy.billing_policy,
        'reason', 'byok_required'
      );
    END IF;
    v_debit_micros := 0;
    v_effective_cap := v_policy.monthly_budget_micros;
  ELSIF v_policy.billing_policy = 'hybrid' THEN
    IF p_byok_verified IS TRUE THEN
      v_debit_micros := 0;
      v_effective_cap := v_policy.monthly_budget_micros;
    ELSE
      v_debit_micros := p_estimated_micros;
      v_effective_cap := LEAST(
        v_policy.monthly_budget_micros,
        v_policy.hybrid_fallback_allowance_micros
      );
    END IF;
  ELSE
    v_debit_micros := p_estimated_micros;
    v_effective_cap := v_policy.monthly_budget_micros;
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT *
    INTO v_existing
    FROM private.merchant_agent_spend_reservations AS r
    WHERE r.merchant_id = p_merchant_id
      AND r.checkpoint = p_checkpoint
      AND COALESCE(r.capability_id, '') = COALESCE(p_capability_id, '')
      AND r.idempotency_key = p_idempotency_key
      AND r.status <> 'released'
    LIMIT 1;
    IF FOUND THEN
      RETURN pg_catalog.jsonb_build_object(
        'allowed', false,
        'reservation_id', v_existing.id,
        'billing_policy', v_policy.billing_policy,
        'reason', CASE
          WHEN v_existing.status IN ('reconciled', 'late_reconciled') THEN 'already_executed'
          ELSE 'in_progress'
        END
      );
    END IF;
  END IF;

  IF v_debit_micros > 0
     AND v_policy.monthly_spent_micros + v_policy.monthly_reserved_micros + v_debit_micros > v_effective_cap THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'billing_policy', v_policy.billing_policy,
      'reason', 'budget_exceeded',
      'remaining_micros', GREATEST(
        v_effective_cap - v_policy.monthly_spent_micros - v_policy.monthly_reserved_micros,
        0
      )
    );
  END IF;

  -- Policy-check-only fast path: zero-debit non-idempotent calls (reads/drafts)
  -- enforce pilot/emergency/BYOK controls without persisting a reservation row.
  IF v_debit_micros = 0 AND p_idempotency_key IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', true,
      'reservation_id', 'zero-cost',
      'billing_policy', v_policy.billing_policy,
      'reserved_micros', 0,
      'remaining_micros', GREATEST(
        v_effective_cap - v_policy.monthly_spent_micros - v_policy.monthly_reserved_micros,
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
    v_debit_micros,
    pg_catalog.clock_timestamp() + interval '15 minutes'
  )
  RETURNING id INTO v_new_id;

  UPDATE private.merchant_agent_spend_policies
  SET monthly_reserved_micros = monthly_reserved_micros + v_debit_micros,
      updated_at = pg_catalog.now()
  WHERE merchant_id = p_merchant_id
  RETURNING GREATEST(
    v_effective_cap - monthly_spent_micros - monthly_reserved_micros,
    0
  ) INTO v_remaining;

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'reservation_id', v_new_id,
    'billing_policy', v_policy.billing_policy,
    'reserved_micros', v_debit_micros,
    'remaining_micros', v_remaining
  );
END;
$$;
ALTER FUNCTION public.reserve_merchant_agent_spend(uuid, text, text, bigint, text, boolean, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reserve_merchant_agent_spend(uuid, text, text, bigint, text, boolean, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_merchant_agent_spend(uuid, text, text, bigint, text, boolean, jsonb)
  TO authenticated;

-- 6. RPC: Reconcile or Release Spend Reservation (server-proof-gated + server-capped)
CREATE OR REPLACE FUNCTION public.reconcile_merchant_agent_spend(
  p_merchant_id uuid,
  p_reservation_id uuid,
  p_actual_micros bigint DEFAULT 0,
  p_release boolean DEFAULT false,
  p_server_proof jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_policy private.merchant_agent_spend_policies%ROWTYPE;
  v_res private.merchant_agent_spend_reservations%ROWTYPE;
  v_month_start date := date_trunc('month', pg_catalog.now())::date;
  v_proof_hash text;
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
  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'actual_micros', p_actual_micros,
      'merchant_id', p_merchant_id,
      'release', COALESCE(p_release, false),
      'reservation_id', p_reservation_id
    )
  );
  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'gateway_reconcile_spend',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  -- Lock policy FIRST (matching reserve_merchant_agent_spend lock order to prevent deadlocks)
  -- and normalize billing period before reconciling cross-month completions.
  SELECT *
  INTO v_policy
  FROM private.merchant_agent_spend_policies
  WHERE merchant_id = p_merchant_id
  FOR UPDATE;

  IF FOUND AND v_policy.period_start < v_month_start THEN
    UPDATE private.merchant_agent_spend_policies
    SET monthly_spent_micros = 0,
        monthly_reserved_micros = COALESCE(
          (
            SELECT SUM(r.reserved_micros)
            FROM private.merchant_agent_spend_reservations AS r
            WHERE r.merchant_id = p_merchant_id
              AND r.status = 'reserved'
          ),
          0
        ),
        period_start = v_month_start,
        updated_at = pg_catalog.now()
    WHERE merchant_id = p_merchant_id
    RETURNING * INTO v_policy;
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

  IF v_res.status IN ('reconciled', 'late_reconciled') THEN
    RETURN pg_catalog.jsonb_build_object('reconciled', true, 'already_finalized', true);
  END IF;

  IF v_res.status = 'released' THEN
    IF p_release THEN
      RETURN pg_catalog.jsonb_build_object('reconciled', true, 'already_finalized', true);
    END IF;
    -- Long-running execution finished after the expiry sweeper released the
    -- reservation: record `late_reconciled` (excluded from active idempotency index
    -- so replacement retries do not cause rollback) and charge bounded actual cost.
    IF p_actual_micros > v_res.reserved_micros THEN
      RAISE EXCEPTION 'actual_exceeds_reserved' USING ERRCODE = '22023';
    END IF;
    UPDATE private.merchant_agent_spend_reservations
    SET status = 'late_reconciled',
        actual_micros = p_actual_micros,
        reconciled_at = pg_catalog.now()
    WHERE id = v_res.id;

    UPDATE private.merchant_agent_spend_policies
    SET monthly_spent_micros = monthly_spent_micros + p_actual_micros,
        updated_at = pg_catalog.now()
    WHERE merchant_id = p_merchant_id;

    RETURN pg_catalog.jsonb_build_object('reconciled', true, 'late_reconciliation', true);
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
ALTER FUNCTION public.reconcile_merchant_agent_spend(uuid, uuid, bigint, boolean, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reconcile_merchant_agent_spend(uuid, uuid, bigint, boolean, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_merchant_agent_spend(uuid, uuid, bigint, boolean, jsonb)
  TO authenticated;

-- 7. RPC: Emit Domain Outbox Event (server-proof-gated + capability/event allowlisted)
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
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_server_proof jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_event_id uuid;
  v_proof_hash text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  IF NOT private.is_declared_merchant_agent_outbox_event(p_capability_id, p_event_type) THEN
    RAISE EXCEPTION 'undeclared_outbox_event' USING ERRCODE = '22023';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'aggregate_id', p_aggregate_id,
      'aggregate_type', p_aggregate_type,
      'branch_id', p_branch_id,
      'capability_id', p_capability_id,
      'capability_version', GREATEST(COALESCE(p_capability_version, 1), 1),
      'event_type', p_event_type,
      'event_version', GREATEST(COALESCE(p_event_version, 1), 1),
      'merchant_id', p_merchant_id,
      'payload', COALESCE(p_payload, '{}'::jsonb),
      'surface', p_surface
    )
  );
  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'gateway_emit_outbox',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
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
ALTER FUNCTION public.emit_merchant_agent_outbox_event(uuid, uuid, text, integer, text, text, text, integer, text, jsonb, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.emit_merchant_agent_outbox_event(uuid, uuid, text, integer, text, text, text, integer, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.emit_merchant_agent_outbox_event(uuid, uuid, text, integer, text, text, text, integer, text, jsonb, jsonb)
  TO authenticated;

-- 8. RPC: Atomic approval claim (`pending` -> `executing`) bound to actor, capability, version, and args_hash
CREATE OR REPLACE FUNCTION public.claim_merchant_agent_approval_for_gateway(
  p_merchant_id uuid,
  p_approval_id uuid,
  p_capability_id text,
  p_expected_version integer,
  p_expected_args_hash text DEFAULT NULL,
  p_server_proof jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_row private.merchant_agent_approvals%ROWTYPE;
  v_expected_tool text;
  v_proof_hash text;
  v_lease_token uuid;
  v_lease_expires_at timestamptz;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_merchant_id IS NULL
     OR p_approval_id IS NULL
     OR p_capability_id IS NULL
     OR p_expected_args_hash IS NULL
     OR pg_catalog.btrim(p_expected_args_hash) = '' THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'approval_id', p_approval_id,
      'capability_id', p_capability_id,
      'expected_args_hash', p_expected_args_hash,
      'expected_version', p_expected_version,
      'merchant_id', p_merchant_id
    )
  );
  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'gateway_claim_approval',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_row
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('claimed', false, 'reason', 'not_found');
  END IF;

  -- Defense-in-depth: re-verify Phase 1 SQL capability RBAC (including post-creation revocation and price vs stock perms).
  IF NOT private.merchant_agent_tool_permitted(v_actor, p_merchant_id, v_row.tool_name, v_row.args_json) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  v_expected_tool := private.resolve_merchant_agent_approval_tool_name(p_capability_id);
  IF v_row.tool_name IS DISTINCT FROM v_expected_tool
     AND v_row.tool_name IS DISTINCT FROM p_capability_id THEN
    RETURN pg_catalog.jsonb_build_object('claimed', false, 'reason', 'capability_mismatch');
  END IF;
  IF v_row.capability_version IS DISTINCT FROM p_expected_version THEN
    RETURN pg_catalog.jsonb_build_object(
      'claimed', false,
      'reason', 'version_mismatch',
      'bound_version', v_row.capability_version
    );
  END IF;
  IF v_row.args_hash IS DISTINCT FROM p_expected_args_hash THEN
    RETURN pg_catalog.jsonb_build_object('claimed', false, 'reason', 'args_mismatch');
  END IF;
  IF v_row.status <> 'pending'
     AND NOT (
       v_row.status = 'executing'
       AND v_row.executing_lease_expires_at IS NOT NULL
       AND v_row.executing_lease_expires_at <= pg_catalog.clock_timestamp()
     ) THEN
    RETURN pg_catalog.jsonb_build_object('claimed', false, 'reason', 'invalid_status');
  END IF;
  IF v_row.expires_at <= pg_catalog.clock_timestamp() THEN
    UPDATE private.merchant_agent_approvals
    SET status = 'expired',
        executing_lease_expires_at = NULL,
        updated_at = pg_catalog.now()
    WHERE id = v_row.id;
    RETURN pg_catalog.jsonb_build_object('claimed', false, 'reason', 'expired');
  END IF;

  v_lease_token := gen_random_uuid();
  v_lease_expires_at := pg_catalog.clock_timestamp() + interval '5 minutes';
  UPDATE private.merchant_agent_approvals
  SET status = 'executing',
      executing_lease_expires_at = v_lease_expires_at,
      executing_lease_token = v_lease_token,
      updated_at = pg_catalog.now()
  WHERE id = v_row.id;

  RETURN pg_catalog.jsonb_build_object(
    'claimed', true,
    'approval_id', v_row.id,
    'lease_token', v_lease_token,
    'expires_at', v_row.expires_at,
    'lease_expires_at', v_lease_expires_at,
    'capability_version', v_row.capability_version,
    'args_json', v_row.args_json,
    'args_hash', v_row.args_hash,
    'expected_state_json', v_row.expected_state_json
  );
END;
$$;
ALTER FUNCTION public.claim_merchant_agent_approval_for_gateway(uuid, uuid, text, integer, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_merchant_agent_approval_for_gateway(uuid, uuid, text, integer, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_merchant_agent_approval_for_gateway(uuid, uuid, text, integer, text, jsonb)
  TO authenticated;

-- 9. RPC: Atomically finalize claimed approval (`executing` -> `pending` | `consumed` | `failed` | `delivery_uncertain`)
--    requiring the active fencing `p_lease_token` and optionally emitting its declared outbox event.
CREATE OR REPLACE FUNCTION public.finalize_merchant_agent_approval_for_gateway(
  p_merchant_id uuid,
  p_approval_id uuid,
  p_outcome text,
  p_lease_token uuid DEFAULT NULL,
  p_outbox jsonb DEFAULT NULL,
  p_server_proof jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_row private.merchant_agent_approvals%ROWTYPE;
  v_proof_hash text;
  v_cap_id text;
  v_expected_tool text;
  v_evt_type text;
  v_branch_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_merchant_id IS NULL
     OR p_approval_id IS NULL
     OR p_lease_token IS NULL
     OR p_outcome NOT IN ('pending', 'consumed', 'failed', 'delivery_uncertain', 'stale') THEN
    RAISE EXCEPTION 'invalid_arguments' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;
  IF NOT private.is_merchant_agent_actor_authorized(v_actor, p_merchant_id) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'approval_id', p_approval_id,
      'lease_token', p_lease_token,
      'merchant_id', p_merchant_id,
      'outbox', p_outbox,
      'outcome', p_outcome
    )
  );
  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'gateway_finalize_approval',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_row
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
    AND status = 'executing'
    AND executing_lease_token = p_lease_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('finalized', false, 'reason', 'lease_token_mismatch_or_not_executing');
  END IF;

  IF p_outcome = 'consumed' THEN
    IF v_row.executing_lease_expires_at IS NULL
       OR v_row.executing_lease_expires_at <= pg_catalog.clock_timestamp()
       OR v_row.expires_at <= pg_catalog.clock_timestamp() THEN
      RETURN pg_catalog.jsonb_build_object('finalized', false, 'reason', 'lease_or_approval_expired');
    END IF;
    IF p_outbox IS NULL THEN
      RAISE EXCEPTION 'outbox_required_for_consumed' USING ERRCODE = '22023';
    END IF;
    v_cap_id := p_outbox->>'capability_id';
    v_evt_type := p_outbox->>'event_type';
    v_expected_tool := private.resolve_merchant_agent_approval_tool_name(v_cap_id);
    IF (v_row.tool_name IS DISTINCT FROM v_expected_tool AND v_row.tool_name IS DISTINCT FROM v_cap_id)
       OR v_row.capability_version IS DISTINCT FROM GREATEST(COALESCE((p_outbox->>'capability_version')::integer, 1), 1) THEN
      RAISE EXCEPTION 'outbox_approval_mismatch' USING ERRCODE = '22023';
    END IF;
    IF NOT private.is_declared_merchant_agent_outbox_event(v_cap_id, v_evt_type) THEN
      RAISE EXCEPTION 'undeclared_outbox_event' USING ERRCODE = '22023';
    END IF;
    v_branch_id := NULLIF(p_outbox->>'branch_id', '')::uuid;
    IF v_branch_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.branches AS b
      WHERE b.id = v_branch_id AND b.merchant_id = p_merchant_id
    ) THEN
      RAISE EXCEPTION 'branch_not_owned' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE private.merchant_agent_approvals
  SET status = p_outcome,
      executing_lease_expires_at = NULL,
      executing_lease_token = NULL,
      consumed_at = CASE WHEN p_outcome = 'consumed' THEN pg_catalog.now() ELSE consumed_at END,
      updated_at = pg_catalog.now()
  WHERE id = v_row.id;

  IF p_outcome = 'consumed' AND p_outbox IS NOT NULL THEN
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
      v_branch_id,
      v_evt_type,
      GREATEST(COALESCE((p_outbox->>'event_version')::integer, 1), 1),
      p_outbox->>'aggregate_type',
      p_outbox->>'aggregate_id',
      v_cap_id,
      GREATEST(COALESCE((p_outbox->>'capability_version')::integer, 1), 1),
      v_actor,
      p_outbox->>'surface',
      COALESCE(p_outbox->'payload', '{}'::jsonb)
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object('finalized', true);
END;
$$;
ALTER FUNCTION public.finalize_merchant_agent_approval_for_gateway(uuid, uuid, text, uuid, jsonb, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.finalize_merchant_agent_approval_for_gateway(uuid, uuid, text, uuid, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finalize_merchant_agent_approval_for_gateway(uuid, uuid, text, uuid, jsonb, jsonb)
  TO authenticated;
