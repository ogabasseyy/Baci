-- Comprehensive PostgreSQL security, RBAC, emergency-stop, atomicity,
-- idempotency, inventory-mode, wallet-release, and reminder-admission checks
-- for 20261130070000_merchant_agent_approvals_and_idempotent_writes.sql.

-- Configure pilot merchant and HMAC server secret as superuser
INSERT INTO private.merchant_agent_pilot_merchants (merchant_id, enabled, note)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true, 'native test pilot')
ON CONFLICT (merchant_id) DO UPDATE SET enabled = true;

INSERT INTO private.merchant_agent_server_secrets (secret_name, secret)
VALUES ('current', 'merchant_agent_test_secret_0123456789abcdef0123456789abcdef')
ON CONFLICT (secret_name) DO UPDATE SET secret = EXCLUDED.secret;

-- Test-only helper (postgres-owned) to mint valid server proofs matching TS server-proof.ts
CREATE OR REPLACE FUNCTION public.test_sign_merchant_agent_proof(
  p_action text,
  p_merchant_id uuid,
  p_user_id uuid,
  p_payload jsonb,
  p_secret text DEFAULT 'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_issued_at text := pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_payload_hash text := private.merchant_agent_payload_hash(p_payload);
  v_canonical text;
  v_sig text;
BEGIN
  v_canonical := 'merchant-agent-rpc-proof:v1'
    || E'\n' || 'merchant_agent_phase1'
    || E'\n' || p_action
    || E'\n' || p_merchant_id::text
    || E'\n' || p_user_id::text
    || E'\n' || v_issued_at
    || E'\n' || v_payload_hash;
  v_sig := pg_catalog.encode(extensions.hmac(v_canonical, p_secret, 'sha256'), 'hex');
  RETURN pg_catalog.jsonb_build_object(
    'version', 'merchant-agent-rpc-proof:v1',
    'scope', 'merchant_agent_phase1',
    'action', p_action,
    'merchant_id', p_merchant_id::text,
    'user_id', p_user_id::text,
    'proof_id', pg_catalog.gen_random_uuid()::text,
    'issued_at', v_issued_at,
    'payload_hash', v_payload_hash,
    'signature', v_sig
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.test_sign_merchant_agent_proof(text, uuid, uuid, jsonb, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- TEST 1: Direct access to ALL 5 private.merchant_agent_* tables denied as
-- authenticated even when USAGE ON SCHEMA private is granted (verifies table ACLs!)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl text;
  v_denied boolean;
BEGIN
  -- Keep USAGE on schema private temporarily to ensure denial comes from TABLE ACLs!
  GRANT USAGE ON SCHEMA private TO authenticated;
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111111"}', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  FOREACH v_tbl IN ARRAY ARRAY[
    'private.merchant_agent_pilot_merchants',
    'private.merchant_agent_server_secrets',
    'private.merchant_agent_approvals',
    'private.merchant_agent_idempotency',
    'private.merchant_agent_reminder_dispatches'
  ] LOOP
    IF has_table_privilege('authenticated', v_tbl, 'SELECT')
       OR has_table_privilege('authenticated', v_tbl, 'INSERT')
       OR has_table_privilege('authenticated', v_tbl, 'UPDATE')
       OR has_table_privilege('authenticated', v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'FAIL: authenticated holds direct table privilege on %', v_tbl;
    END IF;
    v_denied := false;
    BEGIN
      EXECUTE 'SELECT count(*) FROM ' || v_tbl;
    EXCEPTION WHEN insufficient_privilege THEN
      v_denied := true;
    END;
    IF NOT v_denied THEN
      RAISE EXCEPTION 'FAIL: authenticated could read %', v_tbl;
    END IF;
  END LOOP;
  -- Verify private helper functions deny EXECUTE to authenticated even with USAGE on private
  IF has_function_privilege('authenticated', 'private.is_merchant_agent_pilot_enabled(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.compare_merchant_agent_hex(text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.verify_merchant_agent_server_proof(jsonb, text, uuid, uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: authenticated holds EXECUTE on private merchant-agent helpers';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'PASS 1: All 5 private.merchant_agent_* tables and private helper functions deny direct authenticated ACLs';
END $$;

-- ----------------------------------------------------------------------------
-- TEST 2: Non-pilot merchant, restricted staff, and missing/invalid server proofs fail (42501)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pilot uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_non_pilot uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_blog uuid := '22222222-2222-4222-8222-222222222222';
  v_sales uuid := '33333333-3333-4333-8333-333333333333';
  v_exp timestamptz := now() + interval '5 minutes';
  v_args jsonb := jsonb_build_object('productId', 'f1111111-1111-4111-8111-111111111111', 'newPrice', 26000);
  v_proof jsonb;
  v_code text;
BEGIN
  -- 2a. Non-pilot merchant rejected on inventory read & approval creation
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_owner)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.get_merchant_agent_product_inventory(v_non_pilot, ARRAY['f1111111-1111-4111-8111-111111111111'::uuid], NULL);
    RAISE EXCEPTION 'FAIL: non-pilot inventory read succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  -- 2b. Missing/invalid server proof rejected on create_merchant_agent_approval
  BEGIN
    PERFORM public.create_merchant_agent_approval(
      v_pilot, 'adjustProductStockOrPrice', v_args, '{}'::jsonb, '{}'::jsonb, v_exp, '{"bad":true}'::jsonb
    );
    RAISE EXCEPTION 'FAIL: invalid server proof accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  -- 2c. Restricted blog_manager rejected on inventory read, create_order, create_product
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_blog)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.get_merchant_agent_product_inventory(v_pilot, ARRAY['f1111111-1111-4111-8111-111111111111'::uuid], NULL);
    RAISE EXCEPTION 'FAIL: blog_manager inventory read succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  v_proof := public.test_sign_merchant_agent_proof(
    'create_order', v_pilot, v_blog,
    jsonb_build_object('items', jsonb_build_array(jsonb_build_object('name', 'Test', 'quantity', 1, 'price', 1000)), 'order', '{}'::jsonb)
  );
  BEGIN
    PERFORM public.create_merchant_manual_order_idempotent(
      v_pilot, 'idem-blog-1', '{}'::jsonb,
      jsonb_build_array(jsonb_build_object('name', 'Test', 'quantity', 1, 'price', 1000)), v_proof
    );
    RAISE EXCEPTION 'FAIL: blog_manager create_order succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  -- 2d. sales_rep (has products:manage_inventory, NOT products:edit or orders:fulfill or products:create)
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_sales)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Cannot propose price change (needs products:edit)
  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_sales,
    jsonb_build_object(
      'args_json', v_args, 'displayed_diff_json', '{}'::jsonb, 'expected_state_json', '{}'::jsonb,
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'adjustProductStockOrPrice'
    )
  );
  BEGIN
    PERFORM public.create_merchant_agent_approval(
      v_pilot, 'adjustProductStockOrPrice', v_args, '{}'::jsonb, '{}'::jsonb, v_exp, v_proof
    );
    RAISE EXCEPTION 'FAIL: sales_rep price change proposal succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  -- Cannot propose selfFulfillOrder (needs orders:fulfill; use valid proof to isolate RBAC!)
  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_sales,
    jsonb_build_object(
      'args_json', jsonb_build_object('orderId', '10000001-1111-4111-8111-111111111111'),
      'displayed_diff_json', '{}'::jsonb, 'expected_state_json', '{}'::jsonb,
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'selfFulfillOrder'
    )
  );
  BEGIN
    PERFORM public.create_merchant_agent_approval(
      v_pilot, 'selfFulfillOrder', jsonb_build_object('orderId', '10000001-1111-4111-8111-111111111111'),
      '{}'::jsonb, '{}'::jsonb, v_exp, v_proof
    );
    RAISE EXCEPTION 'FAIL: sales_rep selfFulfillOrder succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  -- Cannot create_product (needs products:create; use valid proof to isolate RBAC!)
  v_proof := public.test_sign_merchant_agent_proof(
    'create_product', v_pilot, v_sales,
    jsonb_build_object('product', jsonb_build_object('name', 'Blocked'), 'variant_model', 'legacy', 'variants', '[]'::jsonb)
  );
  BEGIN
    PERFORM public.create_merchant_product_idempotent(
      v_pilot, 'idem-sales-prod', jsonb_build_object('name', 'Blocked'), '[]'::jsonb, 'legacy', v_proof
    );
    RAISE EXCEPTION 'FAIL: sales_rep create_product succeeded';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  RESET ROLE;
  RAISE NOTICE 'PASS 2: Non-pilot, restricted staff, and invalid proof boundaries enforced (42501)';
END $$;

-- ----------------------------------------------------------------------------
-- TEST 3: Emergency-stop (Step 1 DB kill-switch) blocks outstanding approval
-- EVEN with a previously minted, still-valid (<5m) HMAC p_server_proof!
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pilot uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_prod public.products%ROWTYPE;
  v_exp timestamptz := now() + interval '5 minutes';
  v_args jsonb := jsonb_build_object('productId', 'f1111111-1111-4111-8111-111111111111', 'newPrice', 27000);
  v_expected jsonb;
  v_create_proof jsonb;
  v_exec_proof jsonb;
  v_created jsonb;
  v_approval_id uuid;
  v_blocked boolean := false;
BEGIN
  SELECT * INTO v_prod FROM public.products WHERE id = 'f1111111-1111-4111-8111-111111111111';
  v_expected := jsonb_build_object(
    'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
    'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
    'updated_at', v_prod.updated_at
  );

  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_owner)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_create_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', v_args, 'displayed_diff_json', '{"field":"price"}'::jsonb,
      'expected_state_json', v_expected,
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'adjustProductStockOrPrice'
    )
  );
  v_created := public.create_merchant_agent_approval(
    v_pilot, 'adjustProductStockOrPrice', v_args, v_expected, '{"field":"price"}'::jsonb, v_exp, v_create_proof
  );
  v_approval_id := (v_created->>'approval_id')::uuid;

  -- Mint a valid, fresh execute proof BEFORE disabling pilot
  v_exec_proof := public.test_sign_merchant_agent_proof(
    'execute_db_approval', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', 'kill-switch-key', 'merchant_id', v_pilot::text)
  );

  -- Flip Step 1 DB emergency kill-switch
  RESET ROLE;
  UPDATE private.merchant_agent_pilot_merchants SET enabled = false WHERE merchant_id = v_pilot;

  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'kill-switch-key', v_exec_proof);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_blocked := true;
  END;

  RESET ROLE;
  UPDATE private.merchant_agent_pilot_merchants SET enabled = true WHERE merchant_id = v_pilot;

  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: emergency-stop did not block outstanding approval with valid proof';
  END IF;
  RAISE NOTICE 'PASS 3: DB kill-switch immediately blocked outstanding approval with valid proof';
END $$;

-- ----------------------------------------------------------------------------
-- TEST 4: Revoked staff replay rejected (42501) BEFORE returning result_json
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pilot uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_sales uuid := '33333333-3333-4333-8333-333333333333';
  v_prod public.products%ROWTYPE;
  v_exp timestamptz := now() + interval '5 minutes';
  v_args jsonb := jsonb_build_object('productId', 'f1111111-1111-4111-8111-111111111111', 'newStock', 20);
  v_expected jsonb;
  v_proof jsonb;
  v_approval_id uuid;
  v_res jsonb;
  v_blocked boolean := false;
BEGIN
  SELECT * INTO v_prod FROM public.products WHERE id = 'f1111111-1111-4111-8111-111111111111';
  v_expected := jsonb_build_object(
    'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
    'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
    'updated_at', v_prod.updated_at
  );

  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_sales)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_sales,
    jsonb_build_object(
      'args_json', v_args, 'displayed_diff_json', '{"field":"stock"}'::jsonb,
      'expected_state_json', v_expected,
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'adjustProductStockOrPrice'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'adjustProductStockOrPrice', v_args, v_expected, '{"field":"stock"}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'execute_db_approval', v_pilot, v_sales,
    jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', 'sales-stock-key', 'merchant_id', v_pilot::text)
  );
  v_res := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'sales-stock-key', v_proof);
  IF (v_res->>'outcome') IS DISTINCT FROM 'executed' THEN
    RAISE EXCEPTION 'FAIL: sales_rep stock-only execution failed: %', v_res;
  END IF;

  -- Regression check for CWE-347: paired identical byte deltas must NEVER pass compare_merchant_agent_hex
  RESET ROLE;
  IF private.compare_merchant_agent_hex('aa00', 'bb00') IS NOT FALSE
     OR private.compare_merchant_agent_hex('abcdef01', 'abcdef01') IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: compare_merchant_agent_hex failed exact equality check';
  END IF;

  -- Confirm cache_invalidation_outbox was enqueued in same tx
  IF NOT EXISTS (
    SELECT 1 FROM public.cache_invalidation_outbox
    WHERE merchant_id = v_pilot AND target_kind = 'storefront_product' AND target_id = 'simple-count-charger'
  ) THEN
    RAISE EXCEPTION 'FAIL: cache_invalidation_outbox missing after adjustProductStockOrPrice';
  END IF;

  -- Revoke sales_rep permissions
  UPDATE public.staff_members SET status = 'inactive' WHERE user_id = v_sales;

  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'sales-stock-key', v_proof);
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_blocked := true;
  END;

  RESET ROLE;
  UPDATE public.staff_members SET status = 'active' WHERE user_id = v_sales;
  -- Reset stock to 12 for subsequent tests
  UPDATE public.products SET stock = 12, stock_quantity = 12 WHERE id = 'f1111111-1111-4111-8111-111111111111';

  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: revoked staff replay disclosed stored receipt!';
  END IF;
  RAISE NOTICE 'PASS 4: Simple count restock enqueued cache outbox & revoked staff replay blocked (42501)';
END $$;

-- ----------------------------------------------------------------------------
-- TEST 5: Unpublished store 2-branch inventory read + hidden-anchor serialized
-- refusal on stock / allow on price-only + unmanaged + multi-variant boundary
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pilot uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_branch_a uuid := 'd1111111-1111-4111-8111-111111111111';
  v_branch_b uuid := 'd2222222-2222-4222-8222-222222222222';
  v_inv_a jsonb;
  v_inv_b jsonb;
  v_inv_all jsonb;
  v_item jsonb;
  v_exp timestamptz := now() + interval '5 minutes';
  v_proof jsonb;
  v_approval_id uuid;
  v_res jsonb;
  v_prod public.products%ROWTYPE;
  v_anchor public.product_variants%ROWTYPE;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_owner)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- 5a. Hidden-anchor serialized product on UNPUBLISHED store:
  --     parent policy='off', stock=10, anchor policy='serialized_strict' -> 3 (Branch A), 2 (Branch B), 5 (All)
  v_inv_a := public.get_merchant_agent_product_inventory(v_pilot, ARRAY['f3333333-3333-4333-8333-333333333333'::uuid], v_branch_a);
  v_inv_b := public.get_merchant_agent_product_inventory(v_pilot, ARRAY['f3333333-3333-4333-8333-333333333333'::uuid], v_branch_b);
  v_inv_all := public.get_merchant_agent_product_inventory(v_pilot, ARRAY['f3333333-3333-4333-8333-333333333333'::uuid], NULL);

  IF jsonb_array_length(v_inv_a) IS DISTINCT FROM 1
     OR (v_inv_a->0->>'trackingMode') IS DISTINCT FROM 'serialized_strict'
     OR (v_inv_a->0->>'stockScope') IS DISTINCT FROM 'branch'
     OR (v_inv_a->0->>'availableStock')::integer IS DISTINCT FROM 3
     OR (v_inv_a->0->>'totalMerchantUnits')::integer IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'FAIL: Branch A serialized read mismatch: %', v_inv_a;
  END IF;
  IF jsonb_array_length(v_inv_b) IS DISTINCT FROM 1
     OR (v_inv_b->0->>'availableStock')::integer IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'FAIL: Branch B serialized read mismatch: %', v_inv_b;
  END IF;
  IF jsonb_array_length(v_inv_all) IS DISTINCT FROM 1
     OR (v_inv_all->0->>'stockScope') IS DISTINCT FROM 'merchant_wide'
     OR (v_inv_all->0->>'availableStock')::integer IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'FAIL: All-branches serialized read mismatch: %', v_inv_all;
  END IF;

  -- Draft simple product & unmanaged product also returned on unpublished store
  v_inv_all := public.get_merchant_agent_product_inventory(
    v_pilot,
    ARRAY[
      'f1111111-1111-4111-8111-111111111111'::uuid,
      'f2222222-2222-4222-8222-222222222222'::uuid,
      'f4444444-4444-4444-8444-444444444444'::uuid,
      'f5555555-5555-4555-8555-555555555555'::uuid
    ],
    NULL
  );
  IF jsonb_array_length(v_inv_all) <> 4 THEN
    RAISE EXCEPTION 'FAIL: Expected 4 merchant products on unpublished store, got %', v_inv_all;
  END IF;
  SELECT elem INTO v_item FROM jsonb_array_elements(v_inv_all) elem WHERE elem->>'productId' = 'f2222222-2222-4222-8222-222222222222';
  IF v_item->>'trackingMode' <> 'unmanaged' OR (v_item->'availableStock') <> 'null'::jsonb THEN
    RAISE EXCEPTION 'FAIL: Unmanaged product classification mismatch: %', v_item;
  END IF;

  -- 5b. Hidden-anchor serialized product: stock-count write REFUSED; scalar stock untouched!
  RESET ROLE;
  SELECT * INTO v_prod FROM public.products WHERE id = 'f3333333-3333-4333-8333-333333333333';
  SELECT * INTO v_anchor FROM public.product_variants WHERE id = 'a3333333-3333-4333-8333-333333333333';
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', jsonb_build_object('productId', v_prod.id::text, 'newStock', 25),
      'displayed_diff_json', '{}'::jsonb,
      'expected_state_json', jsonb_build_object(
        'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
        'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
        'updated_at', v_prod.updated_at,
        'anchor_variant_id', v_anchor.id::text, 'anchor_policy', v_anchor.inventory_tracking_policy,
        'anchor_updated_at', v_anchor.updated_at
      ),
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'adjustProductStockOrPrice'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'adjustProductStockOrPrice',
    jsonb_build_object('productId', v_prod.id::text, 'newStock', 25),
    jsonb_build_object(
      'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
      'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
      'updated_at', v_prod.updated_at,
      'anchor_variant_id', v_anchor.id::text, 'anchor_policy', v_anchor.inventory_tracking_policy,
      'anchor_updated_at', v_anchor.updated_at
    ),
    '{}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'execute_db_approval', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', 'ser-stock-block', 'merchant_id', v_pilot::text)
  );
  v_res := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'ser-stock-block', v_proof);
  IF (v_res->>'error_code') IS DISTINCT FROM 'SERIALIZED_INVENTORY_REQUIRES_UNIT_RESTOCK' THEN
    RAISE EXCEPTION 'FAIL: Hidden-anchor serialized stock write was not refused: %', v_res;
  END IF;

  -- 5c. Hidden-anchor serialized product: price-only write SUCCEEDS!
  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', jsonb_build_object('productId', v_prod.id::text, 'newPrice', 465000),
      'displayed_diff_json', '{}'::jsonb,
      'expected_state_json', jsonb_build_object(
        'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
        'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
        'updated_at', v_prod.updated_at,
        'anchor_variant_id', v_anchor.id::text, 'anchor_policy', v_anchor.inventory_tracking_policy,
        'anchor_updated_at', v_anchor.updated_at
      ),
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'adjustProductStockOrPrice'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'adjustProductStockOrPrice',
    jsonb_build_object('productId', v_prod.id::text, 'newPrice', 465000),
    jsonb_build_object(
      'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
      'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
      'updated_at', v_prod.updated_at,
      'anchor_variant_id', v_anchor.id::text, 'anchor_policy', v_anchor.inventory_tracking_policy,
      'anchor_updated_at', v_anchor.updated_at
    ),
    '{}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'execute_db_approval', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', 'ser-price-ok', 'merchant_id', v_pilot::text)
  );
  v_res := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'ser-price-ok', v_proof);
  IF (v_res->>'outcome') IS DISTINCT FROM 'executed'
     OR (v_res->'receipt'->>'newPrice')::numeric IS DISTINCT FROM 465000 THEN
    RAISE EXCEPTION 'FAIL: Hidden-anchor serialized price-only write failed: %', v_res;
  END IF;

  -- 5d. Unmanaged product: stock-count refused (STOCK_TRACKING_DISABLED); price-only allowed
  RESET ROLE;
  SELECT * INTO v_prod FROM public.products WHERE id = 'f2222222-2222-4222-8222-222222222222';
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', jsonb_build_object('productId', v_prod.id::text, 'newStock', 5),
      'displayed_diff_json', '{}'::jsonb,
      'expected_state_json', jsonb_build_object(
        'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
        'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
        'updated_at', v_prod.updated_at
      ),
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'adjustProductStockOrPrice'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'adjustProductStockOrPrice',
    jsonb_build_object('productId', v_prod.id::text, 'newStock', 5),
    jsonb_build_object(
      'price', v_prod.price, 'stock_quantity', v_prod.stock_quantity,
      'manage_stock', v_prod.manage_stock, 'inventory_tracking_policy', v_prod.inventory_tracking_policy,
      'updated_at', v_prod.updated_at
    ),
    '{}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'execute_db_approval', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', 'unmanaged-stock-block', 'merchant_id', v_pilot::text)
  );
  v_res := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'unmanaged-stock-block', v_proof);
  IF (v_res->>'error_code') IS DISTINCT FROM 'STOCK_TRACKING_DISABLED' THEN
    RAISE EXCEPTION 'FAIL: Unmanaged stock write was not refused: %', v_res;
  END IF;

  -- 5e. Multi-variant legacy & sku_matrix products refused with VARIANT_PRODUCT_REQUIRES_PRODUCT_EDITOR
  FOREACH v_item IN ARRAY ARRAY[
    jsonb_build_object('id', 'f4444444-4444-4444-8444-444444444444', 'key', 'legacy-var-block'),
    jsonb_build_object('id', 'f5555555-5555-4555-8555-555555555555', 'key', 'sku-matrix-block')
  ] LOOP
    v_proof := public.test_sign_merchant_agent_proof(
      'create_approval', v_pilot, v_owner,
      jsonb_build_object(
        'args_json', jsonb_build_object('productId', v_item->>'id', 'newPrice', 99999),
        'displayed_diff_json', '{}'::jsonb,
        'expected_state_json', '{}'::jsonb,
        'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'tool_name', 'adjustProductStockOrPrice'
      )
    );
    v_approval_id := (public.create_merchant_agent_approval(
      v_pilot, 'adjustProductStockOrPrice',
      jsonb_build_object('productId', v_item->>'id', 'newPrice', 99999),
      '{}'::jsonb, '{}'::jsonb, v_exp, v_proof
    )->>'approval_id')::uuid;

    v_proof := public.test_sign_merchant_agent_proof(
      'execute_db_approval', v_pilot, v_owner,
      jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', v_item->>'key', 'merchant_id', v_pilot::text)
    );
    v_res := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, v_item->>'key', v_proof);
    IF (v_res->>'error_code') IS DISTINCT FROM 'VARIANT_PRODUCT_REQUIRES_PRODUCT_EDITOR' THEN
      RAISE EXCEPTION 'FAIL: Multi-variant product % was not rejected: %', v_item->>'id', v_res;
    END IF;
  END LOOP;

  RESET ROLE;
  RAISE NOTICE 'PASS 5: Unpublished 2-branch serialized read, hidden-anchor enforcement, unmanaged & multi-variant boundaries verified';
END $$;

-- ----------------------------------------------------------------------------
-- TEST 6: Terminal cancelled order guard + selfFulfillOrder wallet release & replay safety
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pilot uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_ord public.orders%ROWTYPE;
  v_exp timestamptz := now() + interval '5 minutes';
  v_proof jsonb;
  v_approval_id uuid;
  v_res jsonb;
  v_replay jsonb;
  v_wallet_balance numeric;
BEGIN
  -- 6a. Paid, already-cancelled order proposed for processing MUST fail ORDER_TERMINAL_CANCELLED
  SELECT * INTO v_ord FROM public.orders WHERE id = '10000002-1111-4111-8111-111111111111';

  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_owner)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', jsonb_build_object('orderId', v_ord.id::text, 'targetStatus', 'processing'),
      'displayed_diff_json', '{}'::jsonb,
      'expected_state_json', jsonb_build_object(
        'shipping_status', v_ord.shipping_status, 'payment_status', v_ord.payment_status,
        'is_cancelled', true, 'updated_at', v_ord.updated_at
      ),
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'updateOrderStatus'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'updateOrderStatus',
    jsonb_build_object('orderId', v_ord.id::text, 'targetStatus', 'processing'),
    jsonb_build_object(
      'shipping_status', v_ord.shipping_status, 'payment_status', v_ord.payment_status,
      'is_cancelled', true, 'updated_at', v_ord.updated_at
    ),
    '{}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'execute_db_approval', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', 'term-cancel-key', 'merchant_id', v_pilot::text)
  );
  v_res := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'term-cancel-key', v_proof);
  IF (v_res->>'error_code') IS DISTINCT FROM 'ORDER_TERMINAL_CANCELLED' THEN
    RAISE EXCEPTION 'FAIL: Cancelled paid order was not rejected: %', v_res;
  END IF;

  -- 6b. selfFulfillOrder releases reserved GIGL merchant_wallet charge (4500) & replay does not double-credit
  RESET ROLE;
  SELECT * INTO v_ord FROM public.orders WHERE id = '10000001-1111-4111-8111-111111111111';
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', jsonb_build_object('orderId', v_ord.id::text, 'carrierName', 'Bike Rider', 'trackingNumber', 'TRK-001'),
      'displayed_diff_json', '{}'::jsonb,
      'expected_state_json', jsonb_build_object(
        'shipping_status', v_ord.shipping_status, 'payment_status', v_ord.payment_status,
        'is_cancelled', false, 'updated_at', v_ord.updated_at
      ),
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'selfFulfillOrder'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'selfFulfillOrder',
    jsonb_build_object('orderId', v_ord.id::text, 'carrierName', 'Bike Rider', 'trackingNumber', 'TRK-001'),
    jsonb_build_object(
      'shipping_status', v_ord.shipping_status, 'payment_status', v_ord.payment_status,
      'is_cancelled', false, 'updated_at', v_ord.updated_at
    ),
    '{}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'execute_db_approval', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'idempotency_key', 'fulfill-wallet-key', 'merchant_id', v_pilot::text)
  );
  v_res := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'fulfill-wallet-key', v_proof);
  v_replay := public.execute_merchant_agent_db_approval(v_approval_id, v_pilot, 'fulfill-wallet-key', v_proof);

  RESET ROLE;
  SELECT available_balance INTO v_wallet_balance FROM public.merchant_wallets WHERE merchant_id = v_pilot;
  IF (v_res->>'outcome') IS DISTINCT FROM 'executed'
     OR (v_res->'receipt'->>'walletRefundedAmount')::numeric IS DISTINCT FROM 4500
     OR (v_replay->>'outcome') IS DISTINCT FROM 'replayed'
     OR v_wallet_balance IS DISTINCT FROM 14500.00 THEN
    RAISE EXCEPTION 'FAIL: selfFulfillOrder wallet release/replay mismatch: res=%, replay=%, bal=%', v_res, v_replay, v_wallet_balance;
  END IF;
  RAISE NOTICE 'PASS 6: Terminal cancelled order blocked & selfFulfillOrder released wallet once (14500.00)';
END $$;

-- ----------------------------------------------------------------------------
-- TEST 7: Reminder admission recheck (paid/email-change -> stale), expired lease
-- recovery, single order_reminders row on repeated complete, delivery_uncertain
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pilot uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_ord public.orders%ROWTYPE;
  v_exp timestamptz := now() + interval '5 minutes';
  v_proof jsonb;
  v_approval_id uuid;
  v_begin jsonb;
  v_attempt_1 uuid;
  v_attempt_2 uuid;
  v_mark jsonb;
  v_complete_1 jsonb;
  v_complete_2 jsonb;
  v_rem_count integer;
BEGIN
  -- 7a. Email change between begin and mark_merchant_agent_reminder_dispatched -> stale_state!
  SELECT * INTO v_ord FROM public.orders WHERE id = '10000003-1111-4111-8111-111111111111';

  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_owner)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', jsonb_build_object('orderId', v_ord.id::text),
      'displayed_diff_json', '{}'::jsonb,
      'expected_state_json', jsonb_build_object(
        'payment_status', v_ord.payment_status, 'shipping_status', v_ord.shipping_status,
        'is_cancelled', false, 'customer_email', v_ord.customer_email, 'updated_at', v_ord.updated_at
      ),
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'sendPaymentReminder'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'sendPaymentReminder', jsonb_build_object('orderId', v_ord.id::text),
    jsonb_build_object(
      'payment_status', v_ord.payment_status, 'shipping_status', v_ord.shipping_status,
      'is_cancelled', false, 'customer_email', v_ord.customer_email, 'updated_at', v_ord.updated_at
    ),
    '{}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'begin_reminder', v_pilot, v_owner,
    jsonb_build_object(
      'approval_id', v_approval_id::text, 'dva_summary', NULL,
      'idempotency_key', 'rem-stale-key', 'merchant_id', v_pilot::text,
      'payment_link', 'https://pilot.test/pay/3'
    )
  );
  v_begin := public.begin_merchant_agent_reminder_dispatch(
    v_approval_id, v_pilot, 'rem-stale-key', 'https://pilot.test/pay/3', NULL, v_proof
  );
  v_attempt_1 := (v_begin->>'attempt_id')::uuid;

  -- Mutate order customer_email between begin and dispatch admission
  RESET ROLE;
  UPDATE public.orders SET customer_email = 'changed@example.test', updated_at = now() + interval '1 second' WHERE id = v_ord.id;

  EXECUTE 'SET LOCAL ROLE authenticated';
  v_proof := public.test_sign_merchant_agent_proof(
    'mark_reminder_dispatched', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'attempt_id', v_attempt_1::text, 'merchant_id', v_pilot::text)
  );
  v_mark := public.mark_merchant_agent_reminder_dispatched(v_approval_id, v_pilot, v_attempt_1, v_proof);
  IF (v_mark->>'admitted')::boolean IS NOT FALSE
     OR (v_mark->>'reason') IS DISTINCT FROM 'stale_state' THEN
    RAISE EXCEPTION 'FAIL: Dispatch admission did not catch email/state change: %', v_mark;
  END IF;

  -- 7b. Expired undispatched lease recovery + old attempt rejected + replay-safe complete (1 order_reminders row)
  RESET ROLE;
  SELECT * INTO v_ord FROM public.orders WHERE id = '10000004-1111-4111-8111-111111111111';
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_proof := public.test_sign_merchant_agent_proof(
    'create_approval', v_pilot, v_owner,
    jsonb_build_object(
      'args_json', jsonb_build_object('orderId', v_ord.id::text),
      'displayed_diff_json', '{}'::jsonb,
      'expected_state_json', jsonb_build_object(
        'payment_status', v_ord.payment_status, 'shipping_status', v_ord.shipping_status,
        'is_cancelled', false, 'customer_email', v_ord.customer_email, 'updated_at', v_ord.updated_at
      ),
      'expires_at', to_char(v_exp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', 'sendPaymentReminder'
    )
  );
  v_approval_id := (public.create_merchant_agent_approval(
    v_pilot, 'sendPaymentReminder', jsonb_build_object('orderId', v_ord.id::text),
    jsonb_build_object(
      'payment_status', v_ord.payment_status, 'shipping_status', v_ord.shipping_status,
      'is_cancelled', false, 'customer_email', v_ord.customer_email, 'updated_at', v_ord.updated_at
    ),
    '{}'::jsonb, v_exp, v_proof
  )->>'approval_id')::uuid;

  v_proof := public.test_sign_merchant_agent_proof(
    'begin_reminder', v_pilot, v_owner,
    jsonb_build_object(
      'approval_id', v_approval_id::text, 'dva_summary', NULL,
      'idempotency_key', 'rem-recover-key', 'merchant_id', v_pilot::text,
      'payment_link', 'https://pilot.test/pay/4'
    )
  );
  v_begin := public.begin_merchant_agent_reminder_dispatch(
    v_approval_id, v_pilot, 'rem-recover-key', 'https://pilot.test/pay/4', NULL, v_proof
  );
  v_attempt_1 := (v_begin->>'attempt_id')::uuid;

  -- Expire lease artificially before transport dispatch
  RESET ROLE;
  UPDATE private.merchant_agent_reminder_dispatches
  SET claim_expires_at = now() - interval '1 second'
  WHERE approval_id = v_approval_id;

  EXECUTE 'SET LOCAL ROLE authenticated';
  v_begin := public.begin_merchant_agent_reminder_dispatch(
    v_approval_id, v_pilot, 'rem-recover-key', 'https://pilot.test/pay/4', NULL, v_proof
  );
  v_attempt_2 := (v_begin->>'attempt_id')::uuid;
  IF v_attempt_2 IS NULL OR v_attempt_2 = v_attempt_1 THEN
    RAISE EXCEPTION 'FAIL: Lease recovery did not issue fresh non-null attempt_id: %', v_begin;
  END IF;

  -- Old attempt_1 must be refused admission
  v_proof := public.test_sign_merchant_agent_proof(
    'mark_reminder_dispatched', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'attempt_id', v_attempt_1::text, 'merchant_id', v_pilot::text)
  );
  v_mark := public.mark_merchant_agent_reminder_dispatched(v_approval_id, v_pilot, v_attempt_1, v_proof);
  IF (v_mark->>'admitted')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'FAIL: Stale attempt_1 was admitted: %', v_mark;
  END IF;

  -- Fresh attempt_2 admitted
  v_proof := public.test_sign_merchant_agent_proof(
    'mark_reminder_dispatched', v_pilot, v_owner,
    jsonb_build_object('approval_id', v_approval_id::text, 'attempt_id', v_attempt_2::text, 'merchant_id', v_pilot::text)
  );
  v_mark := public.mark_merchant_agent_reminder_dispatched(v_approval_id, v_pilot, v_attempt_2, v_proof);
  IF (v_mark->>'admitted')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: Fresh attempt_2 was not admitted: %', v_mark;
  END IF;

  -- Post-dispatch retry of begin returns delivery_uncertain (never sends a second email!)
  v_proof := public.test_sign_merchant_agent_proof(
    'begin_reminder', v_pilot, v_owner,
    jsonb_build_object(
      'approval_id', v_approval_id::text, 'dva_summary', NULL,
      'idempotency_key', 'rem-recover-key', 'merchant_id', v_pilot::text,
      'payment_link', 'https://pilot.test/pay/4'
    )
  );
  v_begin := public.begin_merchant_agent_reminder_dispatch(
    v_approval_id, v_pilot, 'rem-recover-key', 'https://pilot.test/pay/4', NULL, v_proof
  );
  IF (v_begin->>'outcome') IS DISTINCT FROM 'delivery_uncertain' THEN
    RAISE EXCEPTION 'FAIL: Post-dispatch retry did not return delivery_uncertain: %', v_begin;
  END IF;

  -- Even after a concurrent retry flipped the in-flight dispatch to 'delivery_uncertain',
  -- the original matching attempt_2 can STILL record definitive provider acceptance!
  v_proof := public.test_sign_merchant_agent_proof(
    'complete_reminder', v_pilot, v_owner,
    jsonb_build_object(
      'approval_id', v_approval_id::text, 'attempt_id', v_attempt_2::text, 'merchant_id', v_pilot::text,
      'outcome', 'accepted', 'provider_message_id', 'msg-123',
      'receipt_json', '{"toolName":"sendPaymentReminder","sent":true}'::jsonb
    )
  );
  v_complete_1 := public.complete_merchant_agent_reminder_dispatch(
    v_approval_id, v_pilot, v_attempt_2, 'accepted', 'msg-123', '{"toolName":"sendPaymentReminder","sent":true}'::jsonb, v_proof
  );
  v_complete_2 := public.complete_merchant_agent_reminder_dispatch(
    v_approval_id, v_pilot, v_attempt_2, 'accepted', 'msg-123', '{"toolName":"sendPaymentReminder","sent":true}'::jsonb, v_proof
  );

  RESET ROLE;
  SELECT count(*) INTO v_rem_count FROM public.order_reminders WHERE order_id = v_ord.id;
  IF (v_complete_1->>'outcome') IS DISTINCT FROM 'executed'
     OR (v_complete_2->>'outcome') IS DISTINCT FROM 'already_completed'
     OR v_rem_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FAIL: Reminder complete replay inserted wrong rows: c1=%, c2=%, count=%', v_complete_1, v_complete_2, v_rem_count;
  END IF;
  RAISE NOTICE 'PASS 7: Reminder admission recheck, lease recovery, delivery_uncertain, and 1-row replay verified';
END $$;

-- ----------------------------------------------------------------------------
-- TEST 8: Atomic idempotent order & product creation (exact replay, SQL-hash
-- conflict on changed payload, foreign tenant rejection, cache outbox enqueue)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_pilot uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_owner uuid := '11111111-1111-4111-8111-111111111111';
  v_order_payload jsonb := jsonb_build_object(
    'branch_id', 'd1111111-1111-4111-8111-111111111111',
    'customer_id', 'e1111111-1111-4111-8111-111111111111',
    'customer_name', 'Ada Obi',
    'discount_amount', 2000,
    'shipping_fee', 1500,
    'payment_status', 'partially_paid',
    'partial_amount', 20000,
    'payment_method', 'bank_transfer'
  );
  v_items jsonb := jsonb_build_array(
    jsonb_build_object('product_id', 'f1111111-1111-4111-8111-111111111111', 'name', 'Simple Count Charger', 'quantity', 2, 'price', 25000)
  );
  v_items_changed jsonb := jsonb_build_array(
    jsonb_build_object('product_id', 'f1111111-1111-4111-8111-111111111111', 'name', 'Simple Count Charger', 'quantity', 3, 'price', 25000)
  );
  v_prod_payload jsonb := jsonb_build_object(
    'name', 'Agent Snap Earbuds', 'slug', 'agent-snap-earbuds', 'price', 35000, 'stock_quantity', 8, 'status', 'draft'
  );
  v_prod_changed jsonb := jsonb_build_object(
    'name', 'Agent Snap Earbuds', 'slug', 'agent-snap-earbuds', 'price', 39000, 'stock_quantity', 8, 'status', 'draft'
  );
  v_proof jsonb;
  v_res_1 jsonb;
  v_res_2 jsonb;
  v_conflict jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', v_owner)::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- 8a. Create manual order -> server-side total = (2*25000) - 2000 + 1500 = 49500
  v_proof := public.test_sign_merchant_agent_proof(
    'create_order', v_pilot, v_owner, jsonb_build_object('items', v_items, 'order', v_order_payload)
  );
  v_res_1 := public.create_merchant_manual_order_idempotent(v_pilot, 'order-idem-1', v_order_payload, v_items, v_proof);
  v_res_2 := public.create_merchant_manual_order_idempotent(v_pilot, 'order-idem-1', v_order_payload, v_items, v_proof);
  IF (v_res_1->>'outcome') IS DISTINCT FROM 'created'
     OR (v_res_1->'response'->>'orderId') IS NULL
     OR (v_res_1->'response'->>'total')::numeric IS DISTINCT FROM 49500
     OR (v_res_2->>'outcome') IS DISTINCT FROM 'replay'
     OR (v_res_2->'response'->>'orderId') IS DISTINCT FROM (v_res_1->'response'->>'orderId') THEN
    RAISE EXCEPTION 'FAIL: create_order create/replay mismatch: r1=%, r2=%', v_res_1, v_res_2;
  END IF;

  -- Changed order payload with SAME idempotency_key -> IDEMPOTENCY_KEY_CONFLICT via SQL hash
  v_proof := public.test_sign_merchant_agent_proof(
    'create_order', v_pilot, v_owner, jsonb_build_object('items', v_items_changed, 'order', v_order_payload)
  );
  v_conflict := public.create_merchant_manual_order_idempotent(v_pilot, 'order-idem-1', v_order_payload, v_items_changed, v_proof);
  IF (v_conflict->>'error_code') IS DISTINCT FROM 'IDEMPOTENCY_KEY_CONFLICT' THEN
    RAISE EXCEPTION 'FAIL: Changed order payload did not return IDEMPOTENCY_KEY_CONFLICT: %', v_conflict;
  END IF;

  -- Foreign branch rejected (42501)
  v_proof := public.test_sign_merchant_agent_proof(
    'create_order', v_pilot, v_owner,
    jsonb_build_object('items', v_items, 'order', jsonb_set(v_order_payload, '{branch_id}', '"d9999999-9999-4999-8999-999999999999"'))
  );
  BEGIN
    PERFORM public.create_merchant_manual_order_idempotent(
      v_pilot, 'order-foreign-branch',
      jsonb_set(v_order_payload, '{branch_id}', '"d9999999-9999-4999-8999-999999999999"'),
      v_items, v_proof
    );
    RAISE EXCEPTION 'FAIL: Foreign branch accepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;

  -- 8b. Create product via save_mobile_admin_product_with_variants -> exact replay + changed payload conflict + outbox
  v_proof := public.test_sign_merchant_agent_proof(
    'create_product', v_pilot, v_owner,
    jsonb_build_object('product', v_prod_payload, 'variant_model', 'legacy', 'variants', '[]'::jsonb)
  );
  v_res_1 := public.create_merchant_product_idempotent(v_pilot, 'prod-idem-1', v_prod_payload, '[]'::jsonb, 'legacy', v_proof);
  v_res_2 := public.create_merchant_product_idempotent(v_pilot, 'prod-idem-1', v_prod_payload, '[]'::jsonb, 'legacy', v_proof);
  IF (v_res_1->>'outcome') IS DISTINCT FROM 'created'
     OR (v_res_1->'response'->>'productId') IS NULL
     OR (v_res_2->>'outcome') IS DISTINCT FROM 'replay'
     OR (v_res_2->'response'->>'productId') IS DISTINCT FROM (v_res_1->'response'->>'productId') THEN
    RAISE EXCEPTION 'FAIL: create_product create/replay mismatch: r1=%, r2=%', v_res_1, v_res_2;
  END IF;

  v_proof := public.test_sign_merchant_agent_proof(
    'create_product', v_pilot, v_owner,
    jsonb_build_object('product', v_prod_changed, 'variant_model', 'legacy', 'variants', '[]'::jsonb)
  );
  v_conflict := public.create_merchant_product_idempotent(v_pilot, 'prod-idem-1', v_prod_changed, '[]'::jsonb, 'legacy', v_proof);
  IF (v_conflict->>'error_code') IS DISTINCT FROM 'IDEMPOTENCY_KEY_CONFLICT' THEN
    RAISE EXCEPTION 'FAIL: Changed product payload did not return IDEMPOTENCY_KEY_CONFLICT: %', v_conflict;
  END IF;

  -- 8c. DB-side failed-checkout summary aggregate & DB-side low-stock search RPC
  v_res_1 := public.get_merchant_agent_failed_checkout_summary(v_pilot, NULL);
  IF (v_res_1->>'count')::integer IS NULL OR (v_res_1->>'count')::integer < 1 THEN
    RAISE EXCEPTION 'FAIL: get_merchant_agent_failed_checkout_summary returned invalid summary: %', v_res_1;
  END IF;
  v_res_2 := public.search_merchant_agent_low_stock_products(v_pilot, 'd1111111-1111-4111-8111-111111111111', NULL, 5);
  IF jsonb_typeof(v_res_2) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'FAIL: search_merchant_agent_low_stock_products did not return array: %', v_res_2;
  END IF;

  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.cache_invalidation_outbox
    WHERE merchant_id = v_pilot AND target_kind = 'storefront_product' AND target_id = 'agent-snap-earbuds'
  ) THEN
    RAISE EXCEPTION 'FAIL: cache_invalidation_outbox missing after create_merchant_product_idempotent';
  END IF;
  RAISE NOTICE 'PASS 8: Atomic idempotent order & product creation, SQL-hash conflicts, foreign tenant guards & outbox verified';
END $$;
