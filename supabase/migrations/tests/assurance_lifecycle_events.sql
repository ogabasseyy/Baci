-- =============================================
-- REGRESSION TEST: assurance_lifecycle_events dedupe, RLS separation
-- (orders:view vs orders:edit), append-only protection, and failed inspection status.
--
-- USAGE:
--   psql $DATABASE_URL -v ON_ERROR_STOP=1 -f supabase/migrations/tests/assurance_lifecycle_events.sql
--
-- Runs inside a single transaction and rolls back.
-- =============================================

BEGIN;

DO $$
DECLARE
  v_owner_id uuid := gen_random_uuid();
  v_staff_view_id uuid := gen_random_uuid();
  v_staff_edit_id uuid := gen_random_uuid();
  v_other_owner_id uuid := gen_random_uuid();
  v_merchant_id uuid := gen_random_uuid();
  v_other_merchant_id uuid := gen_random_uuid();
  v_customer_id uuid := gen_random_uuid();
  v_order_id uuid := gen_random_uuid();
  v_item_id uuid := gen_random_uuid();
  v_policy_id uuid := gen_random_uuid();
  v_event_id uuid;
  v_count integer;
  v_deleted integer;
BEGIN
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_owner_id, 'owner-life@example.com', 'x', now(), now(), now()),
    (v_staff_view_id, 'view-life@example.com', 'x', now(), now(), now()),
    (v_staff_edit_id, 'edit-life@example.com', 'x', now(), now(), now()),
    (v_other_owner_id, 'other-life@example.com', 'x', now(), now(), now());

  INSERT INTO public.merchants (id, user_id, business_name, slug, email)
  VALUES
    (v_merchant_id, v_owner_id, 'Lifecycle Merchant', 'life-' || substr(v_merchant_id::text, 1, 8), 'owner-life@example.com'),
    (v_other_merchant_id, v_other_owner_id, 'Other Merchant', 'other-' || substr(v_other_merchant_id::text, 1, 8), 'other-life@example.com');

  INSERT INTO public.staff_members (id, merchant_id, user_id, email, role, permissions, status)
  VALUES
    (gen_random_uuid(), v_merchant_id, v_staff_view_id, 'view-life@example.com', 'sales_rep', '{"orders":{"view":true,"edit":false}}'::jsonb, 'active'),
    (gen_random_uuid(), v_merchant_id, v_staff_edit_id, 'edit-life@example.com', 'sales_rep', '{"orders":{"view":false,"edit":true}}'::jsonb, 'active');

  INSERT INTO public.customers (id, merchant_id, email, first_name, last_name)
  VALUES (v_customer_id, v_merchant_id, 'buyer-life@example.com', 'Kemi', 'Adebayo');

  INSERT INTO public.orders (id, merchant_id, customer_id, customer_name, customer_email, payment_status, shipping_status, subtotal, total)
  VALUES (v_order_id, v_merchant_id, v_customer_id, 'Kemi Adebayo', 'buyer-life@example.com', 'paid', 'delivered', 500000, 500000);

  INSERT INTO public.order_items (id, order_id, product_id, name, price, quantity, has_assurance, assurance_fee)
  VALUES (v_item_id, v_order_id, gen_random_uuid(), 'iPhone 16', 500000, 1, true, 25000);

  INSERT INTO public.order_insurance_policies (
    id, order_id, order_item_id, customer_id, merchant_id,
    mycover_policy_id, mycover_policy_number, mycover_product_id, mycover_reference_id,
    coverage_amount, premium_amount, status, inspection_status, items_insured, source
  ) VALUES (
    v_policy_id, v_order_id, v_item_id, v_customer_id, v_merchant_id,
    'mc_pol_life_1', 'MCA-LIFE-1', 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc', 'baci-life-1',
    500000, 25000, 'active', 'failed', '{"product_name":"iPhone 16"}'::jsonb, 'merchant_confirm'
  );

  -- Staff with orders:edit can insert and update, and duplicate dedupe_key raises 23505
  PERFORM set_config('request.jwt.claim.sub', v_staff_edit_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.assurance_lifecycle_events (
    merchant_id, policy_id, order_id, order_item_id, event_type, dedupe_key, channel, recipient_email, status
  ) VALUES (
    v_merchant_id, v_policy_id, v_order_id, v_item_id, 'inspection_reminder_d2', 'insp:d2:' || v_policy_id::text, 'email_and_push', 'buyer-life@example.com', 'pending'
  ) RETURNING id INTO v_event_id;

  UPDATE public.assurance_lifecycle_events
  SET status = 'sent', updated_at = now()
  WHERE id = v_event_id;

  BEGIN
    INSERT INTO public.assurance_lifecycle_events (
      merchant_id, policy_id, order_id, order_item_id, event_type, dedupe_key, channel, status
    ) VALUES (
      v_merchant_id, v_policy_id, v_order_id, v_item_id, 'inspection_reminder_d2', 'insp:d2:' || v_policy_id::text, 'email', 'pending'
    );
    ASSERT false, 'expected 23505 on duplicate (merchant_id, dedupe_key)';
  EXCEPTION WHEN SQLSTATE '23505' THEN
    NULL;
  END;

  -- Append-only: authenticated orders:edit staff cannot delete lifecycle events
  WITH del AS (
    DELETE FROM public.assurance_lifecycle_events WHERE id = v_event_id RETURNING id
  )
  SELECT count(*) INTO v_deleted FROM del;
  ASSERT v_deleted = 0, 'authenticated staff must not delete assurance lifecycle events';

  -- Staff with orders:view can SELECT, but cannot INSERT or UPDATE
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_staff_view_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT count(*) INTO v_count FROM public.assurance_lifecycle_events WHERE id = v_event_id;
  ASSERT v_count = 1, 'orders:view staff must be able to read merchant lifecycle events';

  BEGIN
    INSERT INTO public.assurance_lifecycle_events (
      merchant_id, policy_id, event_type, dedupe_key, channel, status
    ) VALUES (
      v_merchant_id, v_policy_id, 'inspection_reminder_d5', 'insp:d5:' || v_policy_id::text, 'email', 'pending'
    );
    ASSERT false, 'expected 42501 when orders:view-only staff inserts lifecycle event';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  -- Cross-merchant owner sees 0 rows
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_other_owner_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT count(*) INTO v_count FROM public.assurance_lifecycle_events WHERE id = v_event_id;
  ASSERT v_count = 0, 'cross-merchant owner must not see another merchant lifecycle events';

  -- Cross-merchant owner cannot insert lifecycle events referencing another merchant's policy/order/item
  BEGIN
    INSERT INTO public.assurance_lifecycle_events (
      merchant_id, policy_id, event_type, dedupe_key, channel, status
    ) VALUES (
      v_other_merchant_id, v_policy_id, 'claim_status_notified', 'cross:pol:' || v_policy_id::text, 'email', 'failed'
    );
    ASSERT false, 'expected 42501 when inserting cross-merchant policy_id';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.assurance_lifecycle_events (
      merchant_id, order_id, event_type, dedupe_key, channel, status
    ) VALUES (
      v_other_merchant_id, v_order_id, 'activation_reminder_d0', 'cross:ord:' || v_order_id::text, 'email', 'failed'
    );
    ASSERT false, 'expected 42501 when inserting cross-merchant order_id';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.assurance_lifecycle_events (
      merchant_id, order_item_id, event_type, dedupe_key, channel, status
    ) VALUES (
      v_other_merchant_id, v_item_id, 'activation_reminder_d2', 'cross:item:' || v_item_id::text, 'email', 'failed'
    );
    ASSERT false, 'expected 42501 when inserting cross-merchant order_item_id';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    NULL;
  END;
END;
$$;

ROLLBACK;
