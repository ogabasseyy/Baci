-- Enforce the 10-product Free/Starter cap and the Pro+ multi-branch gate
-- atomically at the database boundary so all writers (web API, bulk import,
-- mobile RPC, relist/unarchive, and direct RLS sessions) share one authoritative
-- guard and serialize concurrent inserts via row-level merchant locks.

CREATE OR REPLACE FUNCTION private.enforce_mobile_admin_product_limit(
  p_merchant_id uuid,
  p_product_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_active_product_count integer;
  v_is_new_product boolean;
  v_plan_expires_at timestamptz;
  v_plan_tier text;
  v_premium_features jsonb;
BEGIN
  IF auth.role() <> 'service_role'
     AND NOT public.has_merchant_access(p_merchant_id) THEN
    RAISE EXCEPTION 'forbidden_mobile_admin_product_limit_check' USING ERRCODE = '42501';
  END IF;

  SELECT NOT EXISTS (
    SELECT 1
    FROM public.products
    WHERE id = p_product_id
      AND merchant_id = p_merchant_id
  ) INTO v_is_new_product;

  IF NOT v_is_new_product THEN
    RETURN;
  END IF;

  SELECT
    m.plan_tier,
    m.plan_expires_at,
    COALESCE(m.premium_features, '[]'::jsonb)
  INTO
    v_plan_tier,
    v_plan_expires_at,
    v_premium_features
  FROM public.merchants m
  WHERE m.id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'merchant_not_found_for_product_limit_check' USING ERRCODE = '23503';
  END IF;

  IF v_plan_tier IN ('pro', 'business', 'enterprise')
     AND (v_plan_expires_at IS NULL OR v_plan_expires_at > now()) THEN
    RETURN;
  END IF;

  IF v_premium_features ?| ARRAY[
    'all_features',
    'product_limit',
    'unlimited_products',
    'bulk_product_import'
  ] THEN
    RETURN;
  END IF;

  SELECT count(*)::integer
  INTO v_active_product_count
  FROM public.products
  WHERE merchant_id = p_merchant_id
    AND status <> 'archived';

  IF v_active_product_count >= 10 THEN
    RAISE SQLSTATE 'PGRST' USING
      message = json_build_object(
        'code', 'requires_upgrade',
        'message', 'Product limit reached',
        'details', 'Your current plan is limited to 10 active products.',
        'hint', 'Upgrade to Baci Pro for unlimited products.'
      )::text,
      detail = json_build_object('status', 402)::text;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_mobile_admin_product_limit(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.enforce_mobile_admin_product_limit(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.enforce_mobile_admin_product_relist_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_active_product_count integer;
  v_plan_expires_at timestamptz;
  v_plan_tier text;
  v_premium_features jsonb;
BEGIN
  IF OLD.status IS DISTINCT FROM 'archived'
     OR NEW.status = 'archived'
     OR NEW.status IS NULL THEN
    RETURN NEW;
  END IF;

  IF auth.role() <> 'service_role'
     AND NOT public.has_merchant_access(NEW.merchant_id) THEN
    RAISE EXCEPTION 'forbidden_mobile_admin_product_relist_limit_check' USING ERRCODE = '42501';
  END IF;

  SELECT
    m.plan_tier,
    m.plan_expires_at,
    COALESCE(m.premium_features, '[]'::jsonb)
  INTO
    v_plan_tier,
    v_plan_expires_at,
    v_premium_features
  FROM public.merchants m
  WHERE m.id = NEW.merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'merchant_not_found_for_product_relist_limit_check' USING ERRCODE = '23503';
  END IF;

  IF v_plan_tier IN ('pro', 'business', 'enterprise')
     AND (v_plan_expires_at IS NULL OR v_plan_expires_at > now()) THEN
    RETURN NEW;
  END IF;

  IF v_premium_features ?| ARRAY[
    'all_features',
    'product_limit',
    'unlimited_products',
    'bulk_product_import'
  ] THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::integer
  INTO v_active_product_count
  FROM public.products
  WHERE merchant_id = NEW.merchant_id
    AND id <> NEW.id
    AND status <> 'archived';

  IF v_active_product_count >= 10 THEN
    RAISE SQLSTATE 'PGRST' USING
      message = json_build_object(
        'code', 'requires_upgrade',
        'message', 'Product limit reached',
        'details', 'Your current plan is limited to 10 active products.',
        'hint', 'Upgrade to Baci Pro for unlimited products.'
      )::text,
      detail = json_build_object('status', 402)::text;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_mobile_admin_product_relist_limit() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.enforce_multi_branch_plan_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_active_branch_count integer;
  v_plan_expires_at timestamptz;
  v_plan_tier text;
  v_premium_features jsonb;
BEGIN
  IF NEW.active IS DISTINCT FROM true THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.active IS TRUE THEN
    RETURN NEW;
  END IF;

  IF auth.role() <> 'service_role'
     AND NOT public.has_merchant_access(NEW.merchant_id) THEN
    RAISE EXCEPTION 'forbidden_multi_branch_plan_check' USING ERRCODE = '42501';
  END IF;

  SELECT
    m.plan_tier,
    m.plan_expires_at,
    COALESCE(m.premium_features, '[]'::jsonb)
  INTO
    v_plan_tier,
    v_plan_expires_at,
    v_premium_features
  FROM public.merchants m
  WHERE m.id = NEW.merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'merchant_not_found_for_multi_branch_plan_check' USING ERRCODE = '23503';
  END IF;

  IF v_plan_tier IN ('pro', 'business', 'enterprise')
     AND (v_plan_expires_at IS NULL OR v_plan_expires_at > now()) THEN
    RETURN NEW;
  END IF;

  IF v_premium_features ?| ARRAY[
    'all_features',
    'multi_branch'
  ] THEN
    RETURN NEW;
  END IF;

  SELECT count(*)::integer
  INTO v_active_branch_count
  FROM public.branches
  WHERE merchant_id = NEW.merchant_id
    AND active = true
    AND (TG_OP <> 'UPDATE' OR id <> NEW.id);

  IF v_active_branch_count >= 1 THEN
    RAISE SQLSTATE 'PGRST' USING
      message = json_build_object(
        'code', 'requires_upgrade',
        'message', 'Multi-branch support requires Baci Pro',
        'details', 'Your current plan includes 1 active branch location.',
        'hint', 'Upgrade to Baci Pro to add more branches.'
      )::text,
      detail = json_build_object('status', 402)::text;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_multi_branch_plan_limit ON public.branches;
CREATE TRIGGER enforce_multi_branch_plan_limit
  BEFORE INSERT OR UPDATE OF active ON public.branches
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_multi_branch_plan_limit();

REVOKE ALL ON FUNCTION private.enforce_multi_branch_plan_limit() FROM PUBLIC, anon, authenticated, service_role;
