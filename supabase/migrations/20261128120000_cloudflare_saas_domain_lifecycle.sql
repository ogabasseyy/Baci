-- Cloudflare for SaaS multi-tenant custom-domain lifecycle.
-- Mirrors the restricted-writer boundary in 20261122064203_wallet_dva_restricted_writer.sql.
-- Does not create login passwords or grant direct table writes to authenticated users.

DO $roles$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'baci_domain_lifecycle_writer'
  ) THEN
    CREATE ROLE baci_domain_lifecycle_writer
      NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
  END IF;
END;
$roles$;

DO $assert_role$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'baci_domain_lifecycle_writer'
      AND NOT rolcanlogin
      AND NOT rolsuper
      AND NOT rolbypassrls
      AND NOT rolcreaterole
      AND NOT rolcreatedb
      AND NOT rolreplication
  ) THEN
    RAISE EXCEPTION
      'baci_domain_lifecycle_writer must be a non-login least-privilege role'
      USING ERRCODE = '42501';
  END IF;
END;
$assert_role$;

CREATE SCHEMA IF NOT EXISTS domain_lifecycle_private;
REVOKE ALL ON SCHEMA domain_lifecycle_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA domain_lifecycle_private TO baci_domain_lifecycle_writer;

-- Database-backed activation gate so direct authenticated RPC calls cannot
-- reserve bindings before the restricted writer and Cloudflare SaaS zone are active.
CREATE TABLE IF NOT EXISTS domain_lifecycle_private.lifecycle_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  saas_onboarding_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE domain_lifecycle_private.lifecycle_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE domain_lifecycle_private.lifecycle_settings
  FROM PUBLIC, anon, authenticated, service_role, baci_domain_lifecycle_writer;
INSERT INTO domain_lifecycle_private.lifecycle_settings (singleton, saas_onboarding_enabled)
VALUES (true, false)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.domain_provider_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id uuid NOT NULL UNIQUE REFERENCES public.domains(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  hostname text NOT NULL UNIQUE,
  dns_routing_provider text NOT NULL DEFAULT 'cloudflare_saas'
    CHECK (dns_routing_provider IN ('cloudflare_saas', 'vercel')),
  cloudflare_zone_id text,
  cloudflare_hostname_id text,
  requested_is_primary boolean NOT NULL DEFAULT false,
  lifecycle_state text NOT NULL DEFAULT 'provisioning'
    CHECK (
      lifecycle_state IN (
        'provisioning',
        'pending_verification',
        'verifying_routing',
        'active',
        'deleting',
        'deleting_reconciling'
      )
    ),
  current_operation_id uuid,
  in_flight_lease_until timestamptz,
  cloudflare_create_state text NOT NULL DEFAULT 'none'
    CHECK (
      cloudflare_create_state IN (
        'none',
        'in_flight',
        'indeterminate',
        'confirmed',
        'deleted'
      )
    ),
  vercel_create_state text NOT NULL DEFAULT 'none'
    CHECK (
      vercel_create_state IN (
        'none',
        'in_flight',
        'indeterminate',
        'confirmed',
        'deleted'
      )
    ),
  next_reconcile_at timestamptz,
  provider_verification_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_domain_provider_bindings_merchant_id
  ON public.domain_provider_bindings (merchant_id);

CREATE INDEX IF NOT EXISTS idx_domain_provider_bindings_reconcile_due
  ON public.domain_provider_bindings (next_reconcile_at)
  WHERE lifecycle_state IN ('provisioning', 'verifying_routing', 'deleting', 'deleting_reconciling');

CREATE TABLE IF NOT EXISTS domain_lifecycle_private.domain_provider_attempts (
  attempt_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  binding_id uuid NOT NULL REFERENCES public.domain_provider_bindings(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('cloudflare', 'vercel')),
  operation_id uuid NOT NULL,
  state text NOT NULL CHECK (state IN ('in_flight', 'indeterminate', 'confirmed', 'deleted', 'failed')),
  provider_object_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_domain_provider_attempts_binding_provider
  ON domain_lifecycle_private.domain_provider_attempts (binding_id, provider, created_at DESC);

ALTER TABLE public.domain_provider_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.domain_provider_bindings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.domain_provider_bindings TO authenticated;

DROP POLICY IF EXISTS domain_provider_bindings_merchant_select ON public.domain_provider_bindings;
CREATE POLICY domain_provider_bindings_merchant_select
  ON public.domain_provider_bindings
  FOR SELECT
  TO authenticated
  USING (
    public.check_staff_permission(
      auth.uid(),
      domain_provider_bindings.merchant_id,
      'settings',
      'view'
    )
    OR public.check_staff_permission(
      auth.uid(),
      domain_provider_bindings.merchant_id,
      'settings',
      'edit'
    )
  );

-- Allow staff with effective settings.view or settings.edit to read pending/active
-- parent rows in public.domains so onboarding/verification/deletion queries succeed.
DROP POLICY IF EXISTS domains_staff_settings_select ON public.domains;
CREATE POLICY domains_staff_settings_select
  ON public.domains
  FOR SELECT
  TO authenticated
  USING (
    public.check_staff_permission(
      auth.uid(),
      domains.merchant_id,
      'settings',
      'view'
    )
    OR public.check_staff_permission(
      auth.uid(),
      domains.merchant_id,
      'settings',
      'edit'
    )
  );

-- Protect SaaS-bound parent `public.domains` rows from direct client mutations
-- to routing-authoritative columns AND from direct client DELETEs.
CREATE OR REPLACE FUNCTION domain_lifecycle_private.guard_saas_bound_domains_parent_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $trigger$
BEGIN
  IF pg_catalog.current_setting('app.domain_lifecycle_bypass', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.domain_provider_bindings b
    WHERE b.domain_id = OLD.id
  ) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION
        'SaaS-bound domains must be deleted through domain lifecycle RPCs'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.domain IS DISTINCT FROM OLD.domain
      OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
      OR NEW.status IS DISTINCT FROM OLD.status
      OR NEW.ssl_status IS DISTINCT FROM OLD.ssl_status
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.is_primary IS DISTINCT FROM OLD.is_primary
    THEN
      RAISE EXCEPTION
        'SaaS-bound domain routing columns must be updated through domain lifecycle RPCs'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$trigger$;

DROP TRIGGER IF EXISTS trg_guard_saas_bound_domains_parent_update ON public.domains;
CREATE TRIGGER trg_guard_saas_bound_domains_parent_update
  BEFORE UPDATE OR DELETE ON public.domains
  FOR EACH ROW
  EXECUTE FUNCTION domain_lifecycle_private.guard_saas_bound_domains_parent_update();

-- Helper: verify caller is owner or active staff with effective settings.edit
-- permission for the exact selected merchant ID.
CREATE OR REPLACE FUNCTION domain_lifecycle_private.resolve_authorized_merchant_for_domain_edit(
  p_merchant_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_merchant_id IS NULL
    OR NOT public.check_staff_permission(v_uid, p_merchant_id, 'settings', 'edit')
  THEN
    RAISE EXCEPTION 'forbidden_settings_edit' USING ERRCODE = '42501';
  END IF;

  RETURN p_merchant_id;
END;
$fn$;

-- Merchant-callable Intent RPC 1: Reserve BYOD SaaS domain onboarding
CREATE OR REPLACE FUNCTION public.reserve_merchant_domain_onboarding(
  p_merchant_id uuid,
  p_hostname text,
  p_is_primary boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_merchant_id uuid;
  v_hostname text;
  v_tld text;
  v_entitled boolean := false;
  v_enabled boolean := false;
  v_existing public.domain_provider_bindings%ROWTYPE;
  v_domain_id uuid;
  v_op_id uuid := gen_random_uuid();
  v_lease_until timestamptz := now() + interval '30 seconds';
BEGIN
  v_merchant_id := domain_lifecycle_private.resolve_authorized_merchant_for_domain_edit(p_merchant_id);

  SELECT s.saas_onboarding_enabled
  INTO v_enabled
  FROM domain_lifecycle_private.lifecycle_settings s
  WHERE s.singleton IS TRUE;

  IF coalesce(v_enabled, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'cloudflare_saas_onboarding_disabled' USING ERRCODE = 'P0001';
  END IF;

  v_hostname := pg_catalog.lower(pg_catalog.btrim(coalesce(p_hostname, '')));

  IF v_hostname = ''
    OR length(v_hostname) > 253
    OR v_hostname !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
  THEN
    RAISE EXCEPTION 'invalid_hostname' USING ERRCODE = '22023';
  END IF;

  SELECT (
    (
      jsonb_typeof(m.premium_features) = 'array'
      AND (
        m.premium_features ? 'custom_domain'
        OR m.premium_features ? 'all_features'
      )
    )
    OR (
      m.plan_tier IN ('starter', 'pro', 'business', 'enterprise')
      AND (m.plan_expires_at IS NULL OR m.plan_expires_at > now())
    )
  )
  INTO v_entitled
  FROM public.merchants m
  WHERE m.id = v_merchant_id;

  IF coalesce(v_entitled, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'custom_domain_entitlement_required' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('domain_reserve:' || v_hostname, 0)
  );

  SELECT b.*
  INTO v_existing
  FROM public.domain_provider_bindings b
  WHERE b.hostname = v_hostname
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.merchant_id <> v_merchant_id THEN
      RAISE EXCEPTION 'domain_already_registered' USING ERRCODE = '23505';
    END IF;

    IF v_existing.lifecycle_state IN ('deleting', 'deleting_reconciling') THEN
      RAISE EXCEPTION 'domain_deletion_in_progress' USING ERRCODE = 'P0001';
    END IF;

    IF v_existing.in_flight_lease_until IS NOT NULL
      AND v_existing.in_flight_lease_until > now()
    THEN
      RETURN jsonb_build_object(
        'status', 'in_flight',
        'domain_id', v_existing.domain_id,
        'binding_id', v_existing.id,
        'operation_id', v_existing.current_operation_id,
        'lifecycle_state', v_existing.lifecycle_state,
        'verification_records', v_existing.provider_verification_records
      );
    END IF;

    -- Lease expired: take over with a new operation_id while preserving
    -- existing unresolved attempts in domain_provider_attempts.
    UPDATE public.domain_provider_bindings
    SET current_operation_id = v_op_id,
        in_flight_lease_until = v_lease_until,
        next_reconcile_at = v_lease_until,
        requested_is_primary = coalesce(p_is_primary, requested_is_primary),
        updated_at = now()
    WHERE id = v_existing.id;

    RETURN jsonb_build_object(
      'status', 'resumed',
      'domain_id', v_existing.domain_id,
      'binding_id', v_existing.id,
      'operation_id', v_op_id,
      'lifecycle_state', v_existing.lifecycle_state,
      'cloudflare_zone_id', v_existing.cloudflare_zone_id,
      'cloudflare_hostname_id', v_existing.cloudflare_hostname_id,
      'cloudflare_create_state', v_existing.cloudflare_create_state,
      'vercel_create_state', v_existing.vercel_create_state,
      'verification_records', v_existing.provider_verification_records
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.domains d WHERE pg_catalog.lower(d.domain) = v_hostname
  ) THEN
    RAISE EXCEPTION 'domain_already_registered' USING ERRCODE = '23505';
  END IF;

  v_tld := '.' || pg_catalog.split_part(v_hostname, '.', pg_catalog.array_length(pg_catalog.string_to_array(v_hostname, '.'), 1));

  -- Always insert parent domains row with is_primary = false + valid pending
  -- verification_token and expiry (satisfies domains_check & unique primary index).
  INSERT INTO public.domains (
    merchant_id,
    domain,
    tld,
    domain_type,
    status,
    ssl_status,
    is_primary,
    verification_token,
    verification_token_expires_at
  )
  VALUES (
    v_merchant_id,
    v_hostname,
    v_tld,
    'custom',
    'pending',
    'pending',
    false,
    gen_random_uuid()::text,
    now() + interval '48 hours'
  )
  RETURNING id INTO v_domain_id;

  INSERT INTO public.domain_provider_bindings (
    domain_id,
    merchant_id,
    hostname,
    dns_routing_provider,
    requested_is_primary,
    lifecycle_state,
    current_operation_id,
    in_flight_lease_until,
    next_reconcile_at
  )
  VALUES (
    v_domain_id,
    v_merchant_id,
    v_hostname,
    'cloudflare_saas',
    coalesce(p_is_primary, false),
    'provisioning',
    v_op_id,
    v_lease_until,
    v_lease_until
  );

  RETURN jsonb_build_object(
    'status', 'reserved',
    'domain_id', v_domain_id,
    'operation_id', v_op_id,
    'lifecycle_state', 'provisioning'
  );
END;
$fn$;

-- Merchant-callable Intent RPC 2: Request deletion of a merchant-owned domain
CREATE OR REPLACE FUNCTION public.request_merchant_domain_deletion(
  p_merchant_id uuid,
  p_hostname text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_merchant_id uuid;
  v_hostname text;
  v_domain_id uuid;
  v_binding public.domain_provider_bindings%ROWTYPE;
  v_op_id uuid := gen_random_uuid();
  v_lease_until timestamptz := now() + interval '30 seconds';
BEGIN
  v_merchant_id := domain_lifecycle_private.resolve_authorized_merchant_for_domain_edit(p_merchant_id);
  v_hostname := pg_catalog.lower(pg_catalog.btrim(coalesce(p_hostname, '')));

  SELECT d.id
  INTO v_domain_id
  FROM public.domains d
  WHERE d.merchant_id = v_merchant_id
    AND pg_catalog.lower(d.domain) = v_hostname
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  SELECT b.*
  INTO v_binding
  FROM public.domain_provider_bindings b
  WHERE b.domain_id = v_domain_id
  FOR UPDATE;

  IF NOT FOUND THEN
    -- Legacy Vercel BYOD or Baci-purchased domain (no SaaS binding)
    RETURN jsonb_build_object(
      'status', 'legacy',
      'domain_id', v_domain_id
    );
  END IF;

  IF v_binding.lifecycle_state = 'provisioning'
    AND v_binding.in_flight_lease_until IS NOT NULL
    AND v_binding.in_flight_lease_until > now()
  THEN
    RAISE EXCEPTION 'in_flight_lease_active' USING ERRCODE = 'P0001';
  END IF;

  IF v_binding.lifecycle_state IN ('deleting', 'deleting_reconciling')
    AND v_binding.in_flight_lease_until IS NOT NULL
    AND v_binding.in_flight_lease_until > now()
  THEN
    RETURN jsonb_build_object(
      'status', 'in_flight',
      'domain_id', v_domain_id,
      'binding_id', v_binding.id,
      'operation_id', v_binding.current_operation_id,
      'cloudflare_zone_id', v_binding.cloudflare_zone_id,
      'cloudflare_hostname_id', v_binding.cloudflare_hostname_id,
      'cloudflare_create_state', v_binding.cloudflare_create_state,
      'vercel_create_state', v_binding.vercel_create_state
    );
  END IF;

  UPDATE public.domain_provider_bindings
  SET lifecycle_state = 'deleting',
      current_operation_id = v_op_id,
      in_flight_lease_until = v_lease_until,
      next_reconcile_at = v_lease_until,
      updated_at = now()
  WHERE id = v_binding.id;

  RETURN jsonb_build_object(
    'status', 'deleting',
    'domain_id', v_domain_id,
    'binding_id', v_binding.id,
    'operation_id', v_op_id,
    'cloudflare_zone_id', v_binding.cloudflare_zone_id,
    'cloudflare_hostname_id', v_binding.cloudflare_hostname_id,
    'cloudflare_create_state', v_binding.cloudflare_create_state,
    'vercel_create_state', v_binding.vercel_create_state
  );
END;
$fn$;

-- Merchant-callable Intent RPC 3: Atomically set an active domain as primary
-- (handles SaaS-bound domains cleanly without bypassing the parent guard trigger)
CREATE OR REPLACE FUNCTION public.set_merchant_primary_domain(
  p_merchant_id uuid,
  p_domain text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_merchant_id uuid;
  v_hostname text;
  v_entitled boolean := false;
  v_target public.domains%ROWTYPE;
BEGIN
  v_merchant_id := domain_lifecycle_private.resolve_authorized_merchant_for_domain_edit(p_merchant_id);
  v_hostname := pg_catalog.lower(pg_catalog.btrim(coalesce(p_domain, '')));

  SELECT (
    (
      jsonb_typeof(m.premium_features) = 'array'
      AND (
        m.premium_features ? 'custom_domain'
        OR m.premium_features ? 'all_features'
      )
    )
    OR (
      m.plan_tier IN ('starter', 'pro', 'business', 'enterprise')
      AND (m.plan_expires_at IS NULL OR m.plan_expires_at > now())
    )
  )
  INTO v_entitled
  FROM public.merchants m
  WHERE m.id = v_merchant_id;

  IF coalesce(v_entitled, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'custom_domain_entitlement_required' USING ERRCODE = '42501';
  END IF;

  SELECT d.*
  INTO v_target
  FROM public.domains d
  WHERE d.merchant_id = v_merchant_id
    AND pg_catalog.lower(d.domain) = v_hostname
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'domain_not_found' USING ERRCODE = 'P0001';
  END IF;

  IF v_target.status <> 'active' THEN
    RAISE EXCEPTION 'domain_not_active' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.domain_provider_bindings b
    WHERE b.domain_id = v_target.id
      AND b.lifecycle_state IN ('deleting', 'deleting_reconciling')
  ) THEN
    RAISE EXCEPTION 'domain_deletion_in_progress' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.set_config('app.domain_lifecycle_bypass', 'on', true);

  UPDATE public.domains
  SET is_primary = false,
      updated_at = now()
  WHERE merchant_id = v_merchant_id
    AND is_primary IS TRUE
    AND id <> v_target.id;

  UPDATE public.domains
  SET is_primary = true,
      updated_at = now()
  WHERE id = v_target.id;

  RETURN jsonb_build_object(
    'status', 'updated',
    'domain_id', v_target.id,
    'domain', v_target.domain
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.reserve_merchant_domain_onboarding(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_merchant_domain_onboarding(uuid, text, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.request_merchant_domain_deletion(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_merchant_domain_deletion(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.set_merchant_primary_domain(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_merchant_primary_domain(uuid, text) TO authenticated;

-- Trusted Server-Only RPC 1: Claim due bindings exclusively (post-commit safe)
CREATE OR REPLACE FUNCTION domain_lifecycle_private.claim_due_domain_bindings(
  p_limit int DEFAULT 10,
  p_lease_seconds int DEFAULT 30
)
RETURNS SETOF public.domain_provider_bindings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_limit int := GREATEST(1, LEAST(coalesce(p_limit, 10), 50));
  v_lease_secs int := GREATEST(10, LEAST(coalesce(p_lease_seconds, 30), 300));
  v_lease_until timestamptz := now() + pg_catalog.make_interval(secs => v_lease_secs);
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT b.id
    FROM public.domain_provider_bindings b
    WHERE (b.in_flight_lease_until IS NULL OR b.in_flight_lease_until <= now())
      AND b.lifecycle_state IN ('provisioning', 'verifying_routing', 'deleting', 'deleting_reconciling')
      AND (b.next_reconcile_at IS NULL OR b.next_reconcile_at <= now())
    ORDER BY coalesce(b.next_reconcile_at, b.updated_at) ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.domain_provider_bindings b
  SET current_operation_id = gen_random_uuid(),
      in_flight_lease_until = v_lease_until,
      next_reconcile_at = v_lease_until,
      updated_at = now()
  FROM due
  WHERE b.id = due.id
  RETURNING b.*;
END;
$fn$;

-- Trusted Server-Only RPC 2: Record provider attempt / result (fenced by operation_id)
CREATE OR REPLACE FUNCTION domain_lifecycle_private.record_domain_provider_result(
  p_domain_id uuid,
  p_operation_id uuid,
  p_provider text,
  p_state text,
  p_cloudflare_zone_id text DEFAULT NULL,
  p_cloudflare_hostname_id text DEFAULT NULL,
  p_verification_records jsonb DEFAULT NULL,
  p_next_reconcile_seconds int DEFAULT NULL
)
RETURNS public.domain_provider_bindings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_binding public.domain_provider_bindings%ROWTYPE;
  v_next_reconcile timestamptz;
BEGIN
  SELECT b.*
  INTO v_binding
  FROM public.domain_provider_bindings b
  WHERE b.domain_id = p_domain_id
    AND b.current_operation_id = p_operation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'stale_or_invalid_operation_id' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO domain_lifecycle_private.domain_provider_attempts (
    binding_id,
    provider,
    operation_id,
    state,
    provider_object_id,
    resolved_at
  )
  VALUES (
    v_binding.id,
    p_provider,
    p_operation_id,
    p_state,
    CASE WHEN p_provider = 'cloudflare' THEN p_cloudflare_hostname_id ELSE NULL END,
    CASE WHEN p_state IN ('confirmed', 'deleted', 'failed') THEN now() ELSE NULL END
  );

  v_next_reconcile := CASE
    WHEN p_next_reconcile_seconds IS NOT NULL THEN now() + pg_catalog.make_interval(secs => GREATEST(10, p_next_reconcile_seconds))
    WHEN p_state = 'in_flight' THEN coalesce(v_binding.in_flight_lease_until, now() + interval '30 seconds')
    WHEN p_state = 'indeterminate' THEN now() + interval '120 seconds'
    ELSE v_binding.next_reconcile_at
  END;

  UPDATE public.domain_provider_bindings
  SET cloudflare_zone_id = coalesce(p_cloudflare_zone_id, cloudflare_zone_id),
      cloudflare_hostname_id = coalesce(p_cloudflare_hostname_id, cloudflare_hostname_id),
      cloudflare_create_state = CASE
        WHEN p_provider = 'cloudflare' THEN CASE WHEN p_state = 'failed' THEN 'none' ELSE p_state END
        ELSE cloudflare_create_state
      END,
      vercel_create_state = CASE
        WHEN p_provider = 'vercel' THEN CASE WHEN p_state = 'failed' THEN 'none' ELSE p_state END
        ELSE vercel_create_state
      END,
      provider_verification_records = coalesce(p_verification_records, provider_verification_records),
      next_reconcile_at = v_next_reconcile,
      lifecycle_state = CASE
        WHEN lifecycle_state = 'provisioning'
          AND (CASE WHEN p_provider = 'cloudflare' THEN p_state ELSE cloudflare_create_state END) = 'confirmed'
          AND (CASE WHEN p_provider = 'vercel' THEN p_state ELSE vercel_create_state END) = 'confirmed'
        THEN 'pending_verification'
        WHEN lifecycle_state = 'deleting'
          AND (
            (CASE WHEN p_provider = 'cloudflare' THEN p_state ELSE cloudflare_create_state END) IN ('in_flight', 'indeterminate')
            OR (CASE WHEN p_provider = 'vercel' THEN p_state ELSE vercel_create_state END) IN ('in_flight', 'indeterminate')
          )
        THEN 'deleting_reconciling'
        ELSE lifecycle_state
      END,
      in_flight_lease_until = CASE
        WHEN lifecycle_state = 'provisioning'
          AND (CASE WHEN p_provider = 'cloudflare' THEN p_state ELSE cloudflare_create_state END) = 'confirmed'
          AND (CASE WHEN p_provider = 'vercel' THEN p_state ELSE vercel_create_state END) = 'confirmed'
        THEN NULL
        ELSE in_flight_lease_until
      END,
      updated_at = now()
  WHERE id = v_binding.id
  RETURNING * INTO v_binding;

  RETURN v_binding;
END;
$fn$;

-- Trusted Server-Only RPC 3: Advance to verifying_routing (inbound-only Edge Config probe)
-- Sets a 30s lease + next_reconcile_at so an interrupted probe is automatically
-- recovered by the reconciler or by a subsequent verify retry after lease expiry.
CREATE OR REPLACE FUNCTION domain_lifecycle_private.advance_domain_to_verifying_routing(
  p_domain_id uuid,
  p_operation_id uuid
)
RETURNS public.domain_provider_bindings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_binding public.domain_provider_bindings%ROWTYPE;
  v_lease_until timestamptz := now() + interval '30 seconds';
BEGIN
  UPDATE public.domain_provider_bindings
  SET lifecycle_state = 'verifying_routing',
      current_operation_id = p_operation_id,
      in_flight_lease_until = v_lease_until,
      next_reconcile_at = v_lease_until,
      updated_at = now()
  WHERE domain_id = p_domain_id
    AND (
      lifecycle_state = 'pending_verification'
      OR (
        lifecycle_state = 'verifying_routing'
        AND (in_flight_lease_until IS NULL OR in_flight_lease_until <= now())
      )
    )
  RETURNING * INTO v_binding;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'domain_not_ready_for_routing_verification' USING ERRCODE = 'P0001';
  END IF;

  RETURN v_binding;
END;
$fn$;

-- Trusted Server-Only RPC 4: Commit active + atomic primary swap + ssl_status/verified_at
CREATE OR REPLACE FUNCTION domain_lifecycle_private.commit_domain_active(
  p_domain_id uuid,
  p_operation_id uuid
)
RETURNS public.domain_provider_bindings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_binding public.domain_provider_bindings%ROWTYPE;
BEGIN
  SELECT b.*
  INTO v_binding
  FROM public.domain_provider_bindings b
  WHERE b.domain_id = p_domain_id
    AND b.current_operation_id = p_operation_id
    AND b.lifecycle_state = 'verifying_routing'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'domain_not_in_verifying_routing' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_catalog.set_config('app.domain_lifecycle_bypass', 'on', true);

  IF v_binding.requested_is_primary THEN
    UPDATE public.domains
    SET is_primary = false,
        updated_at = now()
    WHERE merchant_id = v_binding.merchant_id
      AND is_primary IS TRUE
      AND id <> v_binding.domain_id;
  END IF;

  UPDATE public.domains
  SET status = 'active',
      ssl_status = 'active',
      verified_at = now(),
      is_primary = CASE WHEN v_binding.requested_is_primary THEN true ELSE is_primary END,
      updated_at = now()
  WHERE id = v_binding.domain_id;

  UPDATE public.domain_provider_bindings
  SET lifecycle_state = 'active',
      in_flight_lease_until = NULL,
      next_reconcile_at = NULL,
      updated_at = now()
  WHERE id = v_binding.id
  RETURNING * INTO v_binding;

  RETURN v_binding;
END;
$fn$;

-- Trusted Server-Only RPC 5: Withdraw failed routing probe
CREATE OR REPLACE FUNCTION domain_lifecycle_private.withdraw_domain_verifying_routing(
  p_domain_id uuid,
  p_operation_id uuid
)
RETURNS public.domain_provider_bindings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_binding public.domain_provider_bindings%ROWTYPE;
BEGIN
  UPDATE public.domain_provider_bindings
  SET lifecycle_state = 'pending_verification',
      in_flight_lease_until = NULL,
      updated_at = now()
  WHERE domain_id = p_domain_id
    AND current_operation_id = p_operation_id
    AND lifecycle_state = 'verifying_routing'
  RETURNING * INTO v_binding;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'domain_not_in_verifying_routing' USING ERRCODE = 'P0001';
  END IF;

  RETURN v_binding;
END;
$fn$;

-- Trusted Server-Only RPC 6: Finalize deletion only when both providers are terminal or operator reconciled
CREATE OR REPLACE FUNCTION domain_lifecycle_private.finalize_domain_deletion(
  p_domain_id uuid,
  p_operation_id uuid,
  p_operator_reconciled boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  v_binding public.domain_provider_bindings%ROWTYPE;
BEGIN
  SELECT b.*
  INTO v_binding
  FROM public.domain_provider_bindings b
  WHERE b.domain_id = p_domain_id
    AND b.current_operation_id = p_operation_id
    AND b.lifecycle_state IN ('deleting', 'deleting_reconciling')
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'stale_or_invalid_deletion_operation' USING ERRCODE = 'P0001';
  END IF;

  IF NOT coalesce(p_operator_reconciled, false) THEN
    IF v_binding.cloudflare_create_state IN ('in_flight', 'indeterminate', 'confirmed')
      OR v_binding.vercel_create_state IN ('in_flight', 'indeterminate', 'confirmed')
    THEN
      UPDATE public.domain_provider_bindings
      SET lifecycle_state = 'deleting_reconciling',
          in_flight_lease_until = NULL,
          next_reconcile_at = now() + interval '120 seconds',
          updated_at = now()
      WHERE id = v_binding.id;
      RETURN false;
    END IF;
  END IF;

  PERFORM pg_catalog.set_config('app.domain_lifecycle_bypass', 'on', true);
  DELETE FROM public.domains WHERE id = v_binding.domain_id;
  RETURN true;
END;
$fn$;

-- Trusted Server-Only RPC 7: List active SaaS hostnames & zones for cache purge
-- Avoids constructing a service-role client outside the approved cache-drain route.
CREATE OR REPLACE FUNCTION domain_lifecycle_private.list_active_saas_purge_targets(
  p_merchant_id uuid
)
RETURNS TABLE (hostname text, cloudflare_zone_id text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT b.hostname, b.cloudflare_zone_id
  FROM public.domain_provider_bindings b
  WHERE b.merchant_id = p_merchant_id
    AND b.lifecycle_state = 'active'
    AND b.dns_routing_provider = 'cloudflare_saas';
$fn$;

REVOKE ALL ON FUNCTION domain_lifecycle_private.claim_due_domain_bindings(int, int) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION domain_lifecycle_private.record_domain_provider_result(uuid, uuid, text, text, text, text, jsonb, int) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION domain_lifecycle_private.advance_domain_to_verifying_routing(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION domain_lifecycle_private.commit_domain_active(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION domain_lifecycle_private.withdraw_domain_verifying_routing(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION domain_lifecycle_private.finalize_domain_deletion(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION domain_lifecycle_private.list_active_saas_purge_targets(uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION domain_lifecycle_private.claim_due_domain_bindings(int, int) TO baci_domain_lifecycle_writer;
GRANT EXECUTE ON FUNCTION domain_lifecycle_private.record_domain_provider_result(uuid, uuid, text, text, text, text, jsonb, int) TO baci_domain_lifecycle_writer;
GRANT EXECUTE ON FUNCTION domain_lifecycle_private.advance_domain_to_verifying_routing(uuid, uuid) TO baci_domain_lifecycle_writer;
GRANT EXECUTE ON FUNCTION domain_lifecycle_private.commit_domain_active(uuid, uuid) TO baci_domain_lifecycle_writer;
GRANT EXECUTE ON FUNCTION domain_lifecycle_private.withdraw_domain_verifying_routing(uuid, uuid) TO baci_domain_lifecycle_writer;
GRANT EXECUTE ON FUNCTION domain_lifecycle_private.finalize_domain_deletion(uuid, uuid, boolean) TO baci_domain_lifecycle_writer;
GRANT EXECUTE ON FUNCTION domain_lifecycle_private.list_active_saas_purge_targets(uuid) TO baci_domain_lifecycle_writer;

-- Allow storefront merchant resolution for pending SaaS hostnames ONLY during
-- their active 30-second verifying_routing probe window so the routing probe
-- can verify the tenant-specific HTML marker before commit_domain_active runs.
CREATE OR REPLACE FUNCTION public.resolve_storefront_cached_merchant(
  p_identifier text
)
RETURNS TABLE (
  merchant_data jsonb,
  custom_domain text,
  feature_settings jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_identifier text := lower(trim(p_identifier));
  v_active_domain_match_count bigint := 0;
BEGIN
  IF p_identifier IS NULL
    OR octet_length(p_identifier) > 254
    OR trim(p_identifier) = ''
  THEN
    RETURN;
  END IF;

  SELECT count(*)
  INTO v_active_domain_match_count
  FROM public.domains AS d
  WHERE lower(d.domain) = v_identifier
    AND d.status = 'active';

  IF v_active_domain_match_count > 1 THEN
    RAISE EXCEPTION 'ambiguous_active_storefront_domain'
      USING
        ERRCODE = 'P0001',
        DETAIL = format(
          'domain=%s active_match_count=%s',
          v_identifier,
          v_active_domain_match_count
        ),
        HINT = 'Resolve duplicate active domain rows before serving this storefront.';
  END IF;

  RETURN QUERY
  WITH normalized_input AS (
    SELECT v_identifier AS identifier
  ),
  slug_match AS (
    SELECT
      m.id,
      NULL::text AS matched_domain,
      0 AS match_rank
    FROM public.merchants AS m
    CROSS JOIN normalized_input AS input
    WHERE m.slug = input.identifier
    LIMIT 1
  ),
  matched_domain_candidates AS (
    SELECT
      d.domain,
      d.merchant_id,
      COALESCE(d.is_primary, false) AS is_primary,
      d.updated_at,
      d.created_at,
      d.id
    FROM public.domains AS d
    CROSS JOIN normalized_input AS input
    WHERE lower(d.domain) = input.identifier
      AND (
        d.status = 'active'
        OR EXISTS (
          SELECT 1
          FROM public.domain_provider_bindings AS b
          WHERE b.domain_id = d.id
            AND b.lifecycle_state = 'verifying_routing'
            AND (b.in_flight_lease_until IS NULL OR b.in_flight_lease_until > now())
        )
      )
  ),
  domain_match AS (
    SELECT
      candidate.merchant_id AS id,
      candidate.domain::text AS matched_domain,
      1 AS match_rank
    FROM matched_domain_candidates AS candidate
    ORDER BY
      candidate.is_primary DESC,
      candidate.updated_at DESC NULLS LAST,
      candidate.created_at DESC NULLS LAST,
      candidate.id
    LIMIT 1
  ),
  selected_merchant AS (
    SELECT candidate.id, candidate.matched_domain, candidate.match_rank
    FROM (
      SELECT * FROM slug_match
      UNION ALL
      SELECT * FROM domain_match
    ) AS candidate
    ORDER BY candidate.match_rank, candidate.id
    LIMIT 1
  )
  SELECT
    jsonb_build_object(
      'id', m.id,
      'business_name', m.business_name,
      'site_title', m.site_title,
      'site_tagline', m.site_tagline,
      'site_description', m.site_description,
      'business_type', m.business_type,
      'logo_url', m.logo_url,
      'phone', CASE WHEN COALESCE(m.is_published, false) THEN m.phone ELSE '' END,
      'email', CASE WHEN COALESCE(m.is_published, false) THEN m.email ELSE '' END,
      'support_email', CASE WHEN COALESCE(m.is_published, false) THEN m.support_email ELSE '' END,
      'support_phone', CASE WHEN COALESCE(m.is_published, false) THEN m.support_phone ELSE '' END,
      'social_media', m.social_media,
      'brand_colors', m.brand_colors,
      'slug', m.slug,
      'business_address', CASE WHEN COALESCE(m.is_published, false) THEN m.business_address ELSE '' END,
      'legal_entity_name', CASE WHEN COALESCE(m.is_published, false) THEN m.legal_entity_name ELSE NULL END,
      'registered_address', CASE WHEN COALESCE(m.is_published, false) THEN m.registered_address ELSE NULL END,
      'tax_identification_number', CASE WHEN COALESCE(m.is_published, false) THEN m.tax_identification_number ELSE NULL END,
      'trust_profile', CASE WHEN COALESCE(m.is_published, false) THEN m.trust_profile ELSE NULL END,
      'payout_currency', m.payout_currency,
      'paystack_subaccount_code', m.paystack_subaccount_code,
      'is_published', COALESCE(m.is_published, false),
      'template_id', m.template_id,
      'plan_expires_at', m.plan_expires_at,
      'plan_tier', m.plan_tier,
      'premium_features', m.premium_features,
      'country', m.country,
      'hero_slides', m.hero_slides,
      'mobile_hero_slides', m.mobile_hero_slides,
      'favicon_svg_url', m.favicon_svg_url,
      'favicon_png_32_url', m.favicon_png_32_url,
      'favicon_apple_touch_url', m.favicon_apple_touch_url,
      'vat_registration_status', m.vat_registration_status,
      'vat_rate', m.vat_rate,
      'published_config', m.published_config,
      'pages', m.pages,
      'about_page', m.about_page,
      'faq_items', m.faq_items,
      'updated_at', m.updated_at
    ) AS merchant_data,
    COALESCE(sm.matched_domain, primary_domain.domain)::text AS custom_domain,
    CASE
      WHEN fs.merchant_id IS NULL THEN NULL::jsonb
      ELSE (
        jsonb_build_object(
          'about_page_enabled', fs.about_page_enabled,
          'agentic_checkout_enabled', fs.agentic_checkout_enabled,
          'auto_blog_enabled', fs.auto_blog_enabled,
          'blog_enabled', fs.blog_enabled,
          'blog_discover_image_validation_enabled', fs.blog_discover_image_validation_enabled,
          'checkout_collect_phone', fs.checkout_collect_phone,
          'checkout_require_account', fs.checkout_require_account,
          'checkout_show_order_notes', fs.checkout_show_order_notes,
          'contact_page_enabled', fs.contact_page_enabled,
          'credpal_enabled', fs.credpal_enabled,
          'credit_direct_enabled', fs.credit_direct_enabled,
          'credit_direct_max_amount', fs.credit_direct_max_amount,
          'credit_direct_min_amount', fs.credit_direct_min_amount,
          'custom_settings', fs.custom_settings,
          'discount_codes_enabled', fs.discount_codes_enabled,
          'faq_page_enabled', fs.faq_page_enabled,
          'facebook_pixel_id', fs.facebook_pixel_id,
          'free_shipping_threshold', fs.free_shipping_threshold,
          'google_analytics_id', fs.google_analytics_id,
          'google_place_id', fs.google_place_id,
          'google_reviews_enabled', fs.google_reviews_enabled,
          'guest_checkout_enabled', fs.guest_checkout_enabled,
          'juicyway_enabled', fs.juicyway_enabled,
          'klump_enabled', fs.klump_enabled
        )
        ||
        jsonb_build_object(
          'klump_max_amount', fs.klump_max_amount,
          'klump_min_amount', fs.klump_min_amount,
          'korapay_enabled', fs.korapay_enabled,
          'loyalty_enabled', fs.loyalty_enabled,
          'low_stock_threshold', fs.low_stock_threshold,
          'order_tracking_enabled', fs.order_tracking_enabled,
          'pay_on_delivery_enabled', fs.pay_on_delivery_enabled,
          'paystack_enabled', fs.paystack_enabled,
          'preferred_international_gateway', fs.preferred_international_gateway,
          'preferred_local_gateway', fs.preferred_local_gateway,
          'privacy_page_enabled', fs.privacy_page_enabled,
          'repairs_catalog_enabled', fs.repairs_catalog_enabled,
          'reviews_enabled', fs.reviews_enabled,
          'rewards_page_enabled', fs.rewards_page_enabled,
          'shipping_insurance_enabled', fs.shipping_insurance_enabled,
          'shipping_insurance_min_order_value', fs.shipping_insurance_min_order_value,
          'shipping_insurance_opt_in_default', fs.shipping_insurance_opt_in_default,
          'shipping_providers', fs.shipping_providers,
          'show_recent_purchases', fs.show_recent_purchases,
          'show_stock_levels', fs.show_stock_levels,
          'snapchat_pixel_id', fs.snapchat_pixel_id,
          'terms_page_enabled', fs.terms_page_enabled,
          'tiktok_pixel_id', fs.tiktok_pixel_id,
          'twitter_pixel_id', fs.twitter_pixel_id,
          'vtu_airtime_enabled', fs.vtu_airtime_enabled
        )
        ||
        jsonb_build_object(
          'vtu_checkout_addon_amounts', fs.vtu_checkout_addon_amounts,
          'vtu_checkout_addon_enabled', fs.vtu_checkout_addon_enabled,
          'vtu_data_enabled', fs.vtu_data_enabled,
          'vtu_electricity_enabled', fs.vtu_electricity_enabled,
          'vtu_enabled', fs.vtu_enabled,
          'vtu_loyalty_reward_enabled', fs.vtu_loyalty_reward_enabled,
          'vtu_tv_enabled', fs.vtu_tv_enabled,
          'wallet_order_auto_debit_enabled', fs.wallet_order_auto_debit_enabled,
          'wallet_paystack_dva_enabled', fs.wallet_paystack_dva_enabled,
          'customer_device_savings_enabled', fs.customer_device_savings_enabled,
          'customer_device_savings_auto_debit_enabled', fs.customer_device_savings_auto_debit_enabled,
          'customer_device_savings_break_fee_enabled', fs.customer_device_savings_break_fee_enabled,
          'wishlist_enabled', fs.wishlist_enabled
        )
      )
    END AS feature_settings
  FROM selected_merchant AS sm
  JOIN public.merchants AS m ON m.id = sm.id
  LEFT JOIN LATERAL (
    SELECT d.domain
    FROM public.domains AS d
    WHERE d.merchant_id = m.id
      AND d.is_primary = true
      AND d.status = 'active'
    ORDER BY d.updated_at DESC NULLS LAST, d.created_at DESC NULLS LAST, d.id
    LIMIT 1
  ) AS primary_domain ON true
  LEFT JOIN public.merchant_feature_settings AS fs ON fs.merchant_id = m.id;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_storefront_cached_merchant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_cached_merchant(text) TO service_role;
