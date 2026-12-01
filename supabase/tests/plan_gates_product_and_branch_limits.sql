-- =============================================
-- REGRESSION TEST: 10-product Free/Starter cap & Pro+ multi-branch DB guards
--   Verifies that private.enforce_mobile_admin_product_limit,
--   private.enforce_mobile_admin_product_relist_limit, and
--   private.enforce_multi_branch_plan_limit enforce plan tiers, expiry,
--   premium_features overrides, and merchant row locking (FOR UPDATE) directly
--   at the database boundary across inserts, relists, and reactivations.
-- =============================================

BEGIN;

CREATE TEMP TABLE plan_gate_failures(message text);

CREATE FUNCTION pg_temp.assert_plan_gate(ok boolean, msg text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO plan_gate_failures
  SELECT msg WHERE NOT coalesce(ok, false);
$$;

DO $$
DECLARE
  v_free_merchant uuid := '11111111-4554-4000-8000-000000000001';
  v_pro_merchant uuid := '11111111-4554-4000-8000-000000000002';
  v_expired_pro_merchant uuid := '11111111-4554-4000-8000-000000000003';
  v_override_merchant uuid := '11111111-4554-4000-8000-000000000004';
  v_audit_actor uuid := '44444444-4554-4000-8000-000000000001';
  v_archived_product uuid := '22222222-4554-4000-8000-000000000099';
  v_primary_branch uuid := '33333333-4554-4000-8000-000000000001';
  v_inactive_branch uuid := '33333333-4554-4000-8000-000000000002';
  v_sqlstate text;
  v_message text;
  v_rejected boolean;
  v_idx integer;
  v_fn_def text;
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
  )
  VALUES (
    v_audit_actor, '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'plan-gate-actor-4554@example.invalid', 'test',
    now(), now(), now(), '{}'::jsonb, '{}'::jsonb
  )
  ON CONFLICT (id) DO NOTHING;

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('role', 'service_role', 'sub', v_audit_actor::text)::text,
    true
  );
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', v_audit_actor::text, true);
  PERFORM set_config('app.branch_audit_actor_id', v_audit_actor::text, true);

  INSERT INTO public.merchants (id, email, slug, plan_tier, plan_expires_at, premium_features)
  VALUES
    (v_free_merchant, 'free-gate-4554@example.invalid', 'free-gate-4554', 'free', NULL, '[]'::jsonb),
    (v_pro_merchant, 'pro-gate-4554@example.invalid', 'pro-gate-4554', 'pro', now() + interval '30 days', '[]'::jsonb),
    (v_expired_pro_merchant, 'expired-pro-gate-4554@example.invalid', 'expired-pro-gate-4554', 'pro', now() - interval '1 day', '[]'::jsonb),
    (v_override_merchant, 'override-gate-4554@example.invalid', 'override-gate-4554', 'free', NULL, '["multi_branch","unlimited_products"]'::jsonb);

  -- 1. Product limit: Free merchant can create 10 active products, blocked on 11th
  FOR v_idx IN 1..10 LOOP
    INSERT INTO public.products (merchant_id, name, price, status, stock_quantity, stock, manage_stock)
    VALUES (v_free_merchant, 'Free Product ' || v_idx, 1000, 'active', 5, 5, true);
  END LOOP;

  v_rejected := false;
  BEGIN
    INSERT INTO public.products (merchant_id, name, price, status, stock_quantity, stock, manage_stock)
    VALUES (v_free_merchant, 'Free Product 11', 1000, 'active', 5, 5, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    v_rejected := (v_sqlstate = 'PGRST' AND v_message LIKE '%"requires_upgrade"%');
  END;
  PERFORM pg_temp.assert_plan_gate(
    v_rejected,
    'Free merchant 11th active product insert must raise PGRST requires_upgrade'
  );

  -- Archived insert is allowed at 10 active, but relisting to active is blocked
  INSERT INTO public.products (id, merchant_id, name, price, status, stock_quantity, stock, manage_stock)
  VALUES (v_archived_product, v_free_merchant, 'Archived Product', 1000, 'archived', 5, 5, true);

  v_rejected := false;
  BEGIN
    UPDATE public.products SET status = 'active' WHERE id = v_archived_product;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    v_rejected := (v_sqlstate = 'PGRST' AND v_message LIKE '%"requires_upgrade"%');
  END;
  PERFORM pg_temp.assert_plan_gate(
    v_rejected,
    'Free merchant relist from archived to active at cap must raise PGRST requires_upgrade'
  );

  -- Pro merchant and explicit override merchant can exceed 10 active products
  FOR v_idx IN 1..11 LOOP
    INSERT INTO public.products (merchant_id, name, price, status, stock_quantity, stock, manage_stock)
    VALUES (v_pro_merchant, 'Pro Product ' || v_idx, 1000, 'active', 5, 5, true);
    INSERT INTO public.products (merchant_id, name, price, status, stock_quantity, stock, manage_stock)
    VALUES (v_override_merchant, 'Override Product ' || v_idx, 1000, 'active', 5, 5, true);
  END LOOP;

  -- Expired Pro merchant is blocked on 11th active product
  FOR v_idx IN 1..10 LOOP
    INSERT INTO public.products (merchant_id, name, price, status, stock_quantity, stock, manage_stock)
    VALUES (v_expired_pro_merchant, 'Expired Pro Product ' || v_idx, 1000, 'active', 5, 5, true);
  END LOOP;

  v_rejected := false;
  BEGIN
    INSERT INTO public.products (merchant_id, name, price, status, stock_quantity, stock, manage_stock)
    VALUES (v_expired_pro_merchant, 'Expired Pro Product 11', 1000, 'active', 5, 5, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    v_rejected := (v_sqlstate = 'PGRST' AND v_message LIKE '%"requires_upgrade"%');
  END;
  PERFORM pg_temp.assert_plan_gate(
    v_rejected,
    'Expired Pro merchant 11th active product insert must raise PGRST requires_upgrade'
  );

  -- 2. Multi-branch limit: Free merchant gets 1 active branch, blocked on 2nd active or reactivation
  INSERT INTO public.branches (id, merchant_id, name, is_default, active)
  VALUES (v_primary_branch, v_free_merchant, 'Lagos Main', true, true);

  -- Updating the existing active branch remains allowed
  UPDATE public.branches SET name = 'Lagos HQ' WHERE id = v_primary_branch;

  v_rejected := false;
  BEGIN
    INSERT INTO public.branches (merchant_id, name, is_default, active)
    VALUES (v_free_merchant, 'Abuja Branch', false, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    v_rejected := (v_sqlstate = 'PGRST' AND v_message LIKE '%"requires_upgrade"%');
  END;
  PERFORM pg_temp.assert_plan_gate(
    v_rejected,
    'Free merchant 2nd active branch insert must raise PGRST requires_upgrade'
  );

  -- Inactive branch insert is allowed, but reactivating it while 1 active exists is blocked
  INSERT INTO public.branches (id, merchant_id, name, is_default, active)
  VALUES (v_inactive_branch, v_free_merchant, 'Closed Branch', false, false);

  v_rejected := false;
  PERFORM set_config('app.branch_deactivation_rpc', 'on', true);
  BEGIN
    UPDATE public.branches SET active = true WHERE id = v_inactive_branch;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    v_rejected := (v_sqlstate = 'PGRST' AND v_message LIKE '%"requires_upgrade"%');
  END;
  PERFORM set_config('app.branch_deactivation_rpc', '', true);
  PERFORM pg_temp.assert_plan_gate(
    v_rejected,
    'Free merchant branch reactivation at cap must raise PGRST requires_upgrade'
  );

  -- Pro and explicit multi_branch override merchants can create 2+ active branches
  INSERT INTO public.branches (merchant_id, name, is_default, active)
  VALUES
    (v_pro_merchant, 'Pro Branch 1', true, true),
    (v_pro_merchant, 'Pro Branch 2', false, true),
    (v_override_merchant, 'Override Branch 1', true, true),
    (v_override_merchant, 'Override Branch 2', false, true);

  -- Expired Pro merchant is blocked on 2nd active branch
  INSERT INTO public.branches (merchant_id, name, is_default, active)
  VALUES (v_expired_pro_merchant, 'Expired Pro Branch 1', true, true);

  v_rejected := false;
  BEGIN
    INSERT INTO public.branches (merchant_id, name, is_default, active)
    VALUES (v_expired_pro_merchant, 'Expired Pro Branch 2', false, true);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    v_rejected := (v_sqlstate = 'PGRST' AND v_message LIKE '%"requires_upgrade"%');
  END;
  PERFORM pg_temp.assert_plan_gate(
    v_rejected,
    'Expired Pro merchant 2nd active branch insert must raise PGRST requires_upgrade'
  );

  -- 3. Concurrency safety: verify FOR UPDATE merchant row lock in all 3 guard functions
  SELECT pg_get_functiondef('private.enforce_mobile_admin_product_limit(uuid, uuid)'::regprocedure) INTO v_fn_def;
  PERFORM pg_temp.assert_plan_gate(
    v_fn_def ~* '(?s)FROM[[:space:]]+public\.merchants[[:space:]]+m.*FOR[[:space:]]+UPDATE',
    'enforce_mobile_admin_product_limit must lock merchant row FOR UPDATE'
  );

  SELECT pg_get_functiondef('private.enforce_mobile_admin_product_relist_limit()'::regprocedure) INTO v_fn_def;
  PERFORM pg_temp.assert_plan_gate(
    v_fn_def ~* '(?s)FROM[[:space:]]+public\.merchants[[:space:]]+m.*FOR[[:space:]]+UPDATE',
    'enforce_mobile_admin_product_relist_limit must lock merchant row FOR UPDATE'
  );

  SELECT pg_get_functiondef('private.enforce_multi_branch_plan_limit()'::regprocedure) INTO v_fn_def;
  PERFORM pg_temp.assert_plan_gate(
    v_fn_def ~* '(?s)FROM[[:space:]]+public\.merchants[[:space:]]+m.*FOR[[:space:]]+UPDATE',
    'enforce_multi_branch_plan_limit must lock merchant row FOR UPDATE'
  );
END $$;

DO $$
DECLARE
  v_failures text;
BEGIN
  SELECT string_agg(message, E'\n - ') INTO v_failures FROM plan_gate_failures;
  IF v_failures IS NOT NULL THEN
    RAISE EXCEPTION E'Plan gate DB regression failures:\n - %', v_failures;
  END IF;
END $$;

ROLLBACK;
