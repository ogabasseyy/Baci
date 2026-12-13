-- Universal customer order cancellation SSoT + open Oxygen duplicate guard.
BEGIN;
SET LOCAL search_path = pg_catalog, public, extensions;

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES
  ('c1000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000000','authenticated','authenticated','uc-merchant@example.test','test',now(),now(),now(),'{}','{}'),
  ('c1000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000000','authenticated','authenticated','uc-customer@example.test','test',now(),now(),now(),'{}','{}');

SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000001','uc-merchant@example.test','UC Store','uc-store');

INSERT INTO public.customers(id, merchant_id, user_id, first_name, last_name, email)
VALUES
  ('c1000000-0000-4000-8000-000000000021','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000002','Ada','Lovelace','uc-customer@example.test'),
  ('c1000000-0000-4000-8000-000000000022','c1000000-0000-4000-8000-000000000011',NULL,'Guest','Buyer','uc-guest@example.test');

INSERT INTO public.products(id, merchant_id, name, price, status, has_variants, manage_stock, inventory_tracking_policy, stock_quantity)
VALUES
  ('c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000011','Phone',100000,'active',true,true,'serialized_strict',0),
  ('c1000000-0000-4000-8000-000000000033','c1000000-0000-4000-8000-000000000011','Charger',25000,'active',false,false,'off',10);
INSERT INTO public.product_variants(id, product_id, merchant_id, inventory_tracking_policy, stock_quantity, attributes)
VALUES ('c1000000-0000-4000-8000-000000000032','c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000011','inherit',0,'{"color":"black"}'::jsonb);

INSERT INTO public.customer_wallets(id, customer_id, merchant_id, available_balance, total_redeemed)
VALUES ('c1000000-0000-4000-8000-000000000041','c1000000-0000-4000-8000-000000000021','c1000000-0000-4000-8000-000000000011',5000,10000);
INSERT INTO public.customer_savings_goals(id, merchant_id, customer_id, product_id, variant_id, title, target_amount, current_amount, contribution_amount, contribution_frequency, start_date, maturity_date, source_mode, status, spent_at, terms_accepted_at, non_withdrawable_accepted_at)
VALUES ('c1000000-0000-4000-8000-000000000042','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000032','Device Goal',100000,0,1000,'daily',
  (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date,
  (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date + 30,
  'manual','spent',now(),now(),now());

INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token, shipped_at)
VALUES
  -- 1. Paid paystack + wallet + savings + serialized inventory (pre-shipment -> cancellable + refund + reversals)
  ('c1000000-0000-4000-8000-000000000101','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-PAID-PS',100000,100000,'NGN','paid','paystack','processing','uc-tok-101',NULL),
  -- 2. Pending payforme with open pending transaction (must be cancellable!)
  ('c1000000-0000-4000-8000-000000000102','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-PEND-TX',100000,0,'NGN','pending','payforme','pending','uc-tok-102',NULL),
  -- 3. Active processing transaction (in-flight -> must block!)
  ('c1000000-0000-4000-8000-000000000103','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-PROC-TX',100000,0,'NGN','pending','korapay','pending','uc-tok-103',NULL),
  -- 4. Already shipped paid order (must block!)
  ('c1000000-0000-4000-8000-000000000104','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-SHIPPED',100000,100000,'NGN','paid','card','shipped','uc-tok-104',now()),
  -- 5. Unpaid Oxygen order with ZERO workflow rows (must be cancellable AND returned by get_open_oxygen_checkout_order!)
  ('c1000000-0000-4000-8000-000000000105','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-OXY-0',100000,0,'NGN','unpaid','oxygen','pending','uc-tok-105',NULL),
  -- 6. Paid guest juicyway order (must be guest-cancellable + enqueue refund & customer_email!)
  ('c1000000-0000-4000-8000-000000000106','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','uc-guest@example.test','UC-GUEST-PAID',100000,100000,'NGN','paid','juicyway','pending','uc-guest-tok-106',NULL),
  -- 7. Credit Direct BNPL order before shipping (must be cancellable!)
  ('c1000000-0000-4000-8000-000000000107','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-CD',100000,0,'NGN','pending','credit_direct','pending','uc-tok-107',NULL),
  -- 8. Guest booked Oxygen order (tracking token must expose can_cancel=true and guest cancel must enqueue durable release!)
  ('c1000000-0000-4000-8000-000000000108','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','uc-guest@example.test','UC-GUEST-OXY-BOOKED',100000,0,'NGN','unpaid','oxygen','pending','uc-guest-tok-108',NULL);

INSERT INTO oxygen_private.partner_workers(partner_reference, worker_user_id)
VALUES ('uc-partner','c1000000-0000-4000-8000-000000000001');

INSERT INTO oxygen_private.runtime_bindings(merchant_id, worker_user_id, partner_reference, merchant_reference, environment, enabled)
VALUES ('c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000001','uc-partner','uc-merch-ref','production',true);

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES
  ('c1000000-0000-4000-8000-000000000308','c1000000-0000-4000-8000-000000000108','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','web','production','booked',1);

INSERT INTO oxygen_private.provider_states(workflow_id, state)
VALUES
  ('c1000000-0000-4000-8000-000000000308','{"bookingReference":"c1000000-0000-4000-8000-000000000908","booking":{"loan_reference":"c1000000-0000-4000-8000-000000000908","product_amount":100000}}'::jsonb);

INSERT INTO public.order_items(id, order_id, product_id, variant_id, name, price, quantity)
VALUES ('c1000000-0000-4000-8000-000000000201','c1000000-0000-4000-8000-000000000101','c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000032','Phone',100000,1);

INSERT INTO public.variant_inventory(id, merchant_id, order_id, order_item_id, variant_id, status, identifier_type, identifier_value)
VALUES ('c1000000-0000-4000-8000-000000000202','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000101','c1000000-0000-4000-8000-000000000201','c1000000-0000-4000-8000-000000000032','reserved','imei','123456789012345');

INSERT INTO public.customer_wallet_transactions(wallet_id, customer_id, merchant_id, type, amount, balance_after, source_type, source_id, status, description)
VALUES ('c1000000-0000-4000-8000-000000000041','c1000000-0000-4000-8000-000000000021','c1000000-0000-4000-8000-000000000011','redemption',10000,5000,'order_redemption','c1000000-0000-4000-8000-000000000101','completed','Checkout wallet');

INSERT INTO public.customer_savings_redemptions(goal_id, merchant_id, customer_id, order_id, amount, idempotency_key, metadata)
VALUES ('c1000000-0000-4000-8000-000000000042','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','c1000000-0000-4000-8000-000000000101',20000,'uc-savings-redemption-101','{}'::jsonb);

INSERT INTO public.transactions(order_id, merchant_id, transaction_type, amount, currency, gateway, gateway_reference, status)
VALUES
  ('c1000000-0000-4000-8000-000000000101','c1000000-0000-4000-8000-000000000011','payment',70000,'NGN','paystack','ref-uc-101','completed'),
  ('c1000000-0000-4000-8000-000000000102','c1000000-0000-4000-8000-000000000011','payment',100000,'NGN','paystack','ref-uc-102','pending'),
  ('c1000000-0000-4000-8000-000000000103','c1000000-0000-4000-8000-000000000011','payment',100000,'NGN','korapay','ref-uc-103','processing'),
  ('c1000000-0000-4000-8000-000000000106','c1000000-0000-4000-8000-000000000011','payment',100000,'NGN','juicyway','ref-uc-106','completed');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);

DO $$
DECLARE
  v_open jsonb;
  v_can_cancel boolean;
BEGIN
  IF NOT public.customer_order_can_cancel('c1000000-0000-4000-8000-000000000101') THEN
    RAISE EXCEPTION 'Paid pre-shipment paystack order must be cancellable';
  END IF;
  IF NOT public.customer_order_can_cancel('c1000000-0000-4000-8000-000000000102') THEN
    RAISE EXCEPTION 'Order with pending checkout intent must be cancellable';
  END IF;
  IF public.customer_order_can_cancel('c1000000-0000-4000-8000-000000000103') THEN
    RAISE EXCEPTION 'Order with processing payment must be blocked';
  END IF;
  IF public.customer_order_can_cancel('c1000000-0000-4000-8000-000000000104') THEN
    RAISE EXCEPTION 'Shipped order must NEVER be cancellable';
  END IF;
  IF NOT public.customer_order_can_cancel('c1000000-0000-4000-8000-000000000105') THEN
    RAISE EXCEPTION 'Unpaid Oxygen order with 0 workflow rows must be cancellable';
  END IF;
  IF NOT public.customer_order_can_cancel('c1000000-0000-4000-8000-000000000107') THEN
    RAISE EXCEPTION 'Credit Direct pre-shipment order must be cancellable';
  END IF;

  v_open := public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000011','production');
  IF v_open IS NULL OR v_open->>'orderId' <> 'c1000000-0000-4000-8000-000000000105' THEN
    RAISE EXCEPTION 'Expected open Oxygen order with 0 workflow rows, got %', v_open;
  END IF;

  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000101', 'Wrong item') THEN
    RAISE EXCEPTION 'Paid customer cancel returned false';
  END IF;
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000102', 'Changed method') THEN
    RAISE EXCEPTION 'Pending intent cancel returned false';
  END IF;
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000105', 'Duplicate cleanup') THEN
    RAISE EXCEPTION 'Oxygen 0-workflow cancel returned false';
  END IF;
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000107', 'Cancel BNPL') THEN
    RAISE EXCEPTION 'Credit Direct cancel returned false';
  END IF;

  IF public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000011','production') IS NOT NULL THEN
    RAISE EXCEPTION 'Cancelled Oxygen order must not remain open';
  END IF;

  BEGIN
    PERFORM public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000104', 'Too late');
    RAISE EXCEPTION 'Shipped cancel succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'order_not_cancellable' THEN RAISE; END IF;
  END;
END $$;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);

-- Booked Oxygen customer order: direct SQL UPDATE stays blocked, whereas
-- cancel_order_as_customer commits DB cancellation first and allows ONLY post-commit cancel_booking.
INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token, shipped_at)
VALUES ('c1000000-0000-4000-8000-000000000109','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-CUST-OXY-BOOKED',100000,0,'NGN','unpaid','oxygen','pending','uc-tok-109',NULL);

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES ('c1000000-0000-4000-8000-000000000309','c1000000-0000-4000-8000-000000000109','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','web','production','booked',1);

INSERT INTO oxygen_private.provider_states(workflow_id, state)
VALUES ('c1000000-0000-4000-8000-000000000309','{"bookingReference":"c1000000-0000-4000-8000-000000000909","booking":{"loan_reference":"c1000000-0000-4000-8000-000000000909","product_amount":100000}}'::jsonb);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'uc-partner', 'production',
  '{"workflowId":"c1000000-0000-4000-8000-000000000309","workflowVersion":1,"bookingReference":"c1000000-0000-4000-8000-000000000909"}'::jsonb
);
RESET ROLE;

DO $$
BEGIN
  BEGIN
    UPDATE public.orders
    SET shipping_status = 'cancelled', cancelled_by = 'customer'
    WHERE id = 'c1000000-0000-4000-8000-000000000109';
    RAISE EXCEPTION 'Direct SQL cancel of booked Oxygen order must remain blocked';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'order_not_cancellable' THEN RAISE; END IF;
  END;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);

DO $$
BEGIN
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000109', 'Release booked loan') THEN
    RAISE EXCEPTION 'Booked Oxygen customer cancel returned false';
  END IF;
  IF public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000011','production') IS NOT NULL THEN
    RAISE EXCEPTION 'Cancelled booked Oxygen order must not remain open';
  END IF;
  IF (public.oxygen_runtime('status', 'c1000000-0000-4000-8000-000000000309', '{}'::jsonb)->>'executionEnabled') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Default status executionEnabled must remain false after cancellation';
  END IF;
  IF (public.oxygen_runtime('status', 'c1000000-0000-4000-8000-000000000309', '{"forBookingCancellation":true}'::jsonb)->>'executionEnabled') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'forBookingCancellation status must allow post-cancel booking release';
  END IF;
  BEGIN
    PERFORM public.oxygen_runtime('enqueue', 'c1000000-0000-4000-8000-000000000309', '{"version":1,"idempotencyKey":"c1000000-0000-4000-8000-000000000401","command":{"action":"book","equityPercentage":25,"tenure":3}}'::jsonb);
    RAISE EXCEPTION 'Cancelled booked workflow must reject non-cancel actions';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Order unavailable' THEN RAISE; END IF;
  END;
  IF (public.oxygen_runtime('enqueue', 'c1000000-0000-4000-8000-000000000309', '{"version":1,"idempotencyKey":"c1000000-0000-4000-8000-000000000402","command":{"action":"cancel_booking"}}'::jsonb)->>'status') IS DISTINCT FROM 'queued' THEN
    RAISE EXCEPTION 'Cancelled booked workflow must enqueue cancel_booking';
  END IF;
END $$;

RESET ROLE;

-- DB duplicate open-Oxygen checkout fence + registered-customer token lookup gate.
DO $$
DECLARE
  v_first_tok text;
  v_can_reg boolean;
  v_can_guest_booked boolean;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', 'c1000000-0000-4000-8000-000000000002',
      'role', 'authenticated',
      'storefront_order_context', 'route',
      'storefront_order_merchant_id', 'c1000000-0000-4000-8000-000000000011'
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);

  SELECT t.tracking_token INTO v_first_tok
  FROM private.create_storefront_order(
    p_merchant_id := 'c1000000-0000-4000-8000-000000000011',
    p_customer_email := 'uc-customer@example.test',
    p_customer_name := 'Ada Lovelace',
    p_items := '[{"product_id":"c1000000-0000-4000-8000-000000000033","quantity":1,"price":25000,"name":"Charger"}]'::jsonb,
    p_payment_method := 'oxygen',
    p_payment_status := 'unpaid',
    p_user_id := 'c1000000-0000-4000-8000-000000000002',
    p_expected_total := 25000
  ) t;

  BEGIN
    PERFORM private.create_storefront_order(
      p_merchant_id := 'c1000000-0000-4000-8000-000000000011',
      p_customer_email := 'uc-customer@example.test',
      p_customer_name := 'Ada Lovelace',
      p_items := '[{"product_id":"c1000000-0000-4000-8000-000000000033","quantity":1,"price":25000,"name":"Charger"}]'::jsonb,
      p_payment_method := 'oxygen',
      p_payment_status := 'unpaid',
      p_user_id := 'c1000000-0000-4000-8000-000000000002',
      p_expected_total := 25000
    );
    RAISE EXCEPTION 'Duplicate open Oxygen checkout must be rejected at DB boundary';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'duplicate_open_oxygen_order' THEN RAISE; END IF;
  END;

  SELECT t.can_cancel INTO v_can_reg
  FROM public.get_order_tracking('uc-store', NULL, NULL, NULL, v_first_tok) t;
  IF v_can_reg IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Token tracking lookup must NOT expose can_cancel=true on registered-user order, got %', v_can_reg;
  END IF;

  SELECT t.can_cancel INTO v_can_guest_booked
  FROM public.get_order_tracking('uc-store', NULL, NULL, NULL, 'uc-guest-tok-108') t;
  IF v_can_guest_booked IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Token tracking lookup must expose can_cancel=true on guest booked Oxygen order, got %', v_can_guest_booked;
  END IF;

  -- Staging open Oxygen order must NOT block production checkout for the same merchant/customer.
  PERFORM set_config(
    'baci.oxygen_environment',
    '',
    true
  );

  PERFORM set_config('baci.storefront_order_replay_context','',true);
  PERFORM set_config('request.jwt.claims','',true);
  PERFORM set_config('request.jwt.claim.role','',true);
END $$;

-- Unbound merchant (no enabled runtime_bindings row) must attribute workflow-less
-- Oxygen orders to production and NOT match staging lookups.
INSERT INTO auth.users(id, email)
VALUES ('c1000000-0000-4000-8000-000000000003','uc-unbound-merchant@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.merchants(id, user_id, business_name, slug, email)
VALUES ('c1000000-0000-4000-8000-000000000012','c1000000-0000-4000-8000-000000000003','Unbound Merchant','uc-unbound','uc-unbound-merchant@example.test');
INSERT INTO public.customers(id, merchant_id, user_id, first_name, last_name, email)
VALUES ('c1000000-0000-4000-8000-000000000024','c1000000-0000-4000-8000-000000000012','c1000000-0000-4000-8000-000000000002','Ada','Lovelace','uc-customer@example.test');
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000003',true);
INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token)
VALUES ('c1000000-0000-4000-8000-000000000125','c1000000-0000-4000-8000-000000000012','c1000000-0000-4000-8000-000000000024','uc-customer@example.test','UC-UNBOUND-OXY',50000,0,'NGN','unpaid','oxygen','pending','uc-tok-125');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
DO $$
DECLARE
  v_prod_unbound jsonb;
  v_stg_unbound jsonb;
BEGIN
  v_prod_unbound := public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000012', 'production');
  v_stg_unbound := public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000012', 'staging');
  IF v_prod_unbound IS NULL OR (v_prod_unbound->>'orderId')::uuid <> 'c1000000-0000-4000-8000-000000000125' THEN
    RAISE EXCEPTION 'Unbound merchant must surface open workflow-less Oxygen order in production, got %', v_prod_unbound;
  END IF;
  IF v_stg_unbound IS NOT NULL THEN
    RAISE EXCEPTION 'Unbound merchant must NOT attribute workflow-less Oxygen order to staging, got %', v_stg_unbound;
  END IF;
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000125', 'Cleanup unbound test order') THEN
    RAISE EXCEPTION 'Cleanup cancel of unbound Oxygen test order returned false';
  END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'uc-partner', 'production',
  '{"workflowId":"c1000000-0000-4000-8000-000000000308","workflowVersion":1,"bookingReference":"c1000000-0000-4000-8000-000000000908"}'::jsonb
);
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub','',true);

DO $$
DECLARE
  v_can_tok boolean;
  v_can_email boolean;
BEGIN
  SELECT t.can_cancel INTO v_can_tok
  FROM public.get_order_tracking('uc-store', NULL, NULL, NULL, 'uc-guest-tok-106') t;
  IF v_can_tok IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Token tracking lookup should expose can_cancel=true on cancellable paid guest order, got %', v_can_tok;
  END IF;

  SELECT t.can_cancel INTO v_can_email
  FROM public.get_order_tracking('uc-store', NULL, 'UC-GUEST-PAID', 'uc-guest@example.test', NULL) t;
  IF v_can_email IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Email-only tracking lookup must expose can_cancel=false, got %', v_can_email;
  END IF;

  IF NOT public.cancel_storefront_order_as_guest('c1000000-0000-4000-8000-000000000106', 'uc-guest-tok-106', 'Guest changed mind') THEN
    RAISE EXCEPTION 'Guest paid cancel returned false';
  END IF;
  IF NOT public.cancel_storefront_order_as_guest('c1000000-0000-4000-8000-000000000108', 'uc-guest-tok-108', 'Guest booked Oxygen cancel') THEN
    RAISE EXCEPTION 'Guest booked Oxygen cancel returned false';
  END IF;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_bal numeric;
  v_goal numeric;
  v_unit_status text;
  v_actor_type text;
BEGIN
  SELECT available_balance INTO v_bal FROM public.customer_wallets WHERE id = 'c1000000-0000-4000-8000-000000000041';
  IF v_bal <> 15000 THEN
    RAISE EXCEPTION 'Expected wallet balance 15000 after reversal, got %', v_bal;
  END IF;
  SELECT current_amount INTO v_goal FROM public.customer_savings_goals WHERE id = 'c1000000-0000-4000-8000-000000000042';
  IF v_goal <> 20000 THEN
    RAISE EXCEPTION 'Expected savings balance 20000 after reversal, got %', v_goal;
  END IF;
  SELECT actor_type INTO v_actor_type
  FROM public.customer_savings_events
  WHERE goal_id = 'c1000000-0000-4000-8000-000000000042'
    AND event_type = 'savings_order_redemption_reversed'
  ORDER BY created_at DESC
  LIMIT 1;
  IF v_actor_type IS DISTINCT FROM 'customer' THEN
    RAISE EXCEPTION 'Expected savings reversal actor_type customer, got %', v_actor_type;
  END IF;
  SELECT status INTO v_unit_status FROM public.variant_inventory WHERE id = 'c1000000-0000-4000-8000-000000000202';
  IF v_unit_status <> 'available' THEN
    RAISE EXCEPTION 'Expected serialized unit released to available, got %', v_unit_status;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.order_cancellation_side_effects
    WHERE order_id = 'c1000000-0000-4000-8000-000000000101' AND step = 'refund'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.order_cancellation_side_effects
    WHERE order_id = 'c1000000-0000-4000-8000-000000000101' AND step = 'customer_email'
  ) THEN
    RAISE EXCEPTION 'Expected refund and customer_email side effects queued for paid paystack customer cancel';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.order_cancellation_side_effects
    WHERE order_id = 'c1000000-0000-4000-8000-000000000106' AND step = 'customer_email'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.order_cancellation_side_effects
    WHERE order_id = 'c1000000-0000-4000-8000-000000000106' AND step = 'refund'
  ) THEN
    RAISE EXCEPTION 'Expected refund and customer_email side effects for paid guest cancel';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM oxygen_private.booking_cancellation_jobs
    WHERE workflow_id = 'c1000000-0000-4000-8000-000000000308'
      AND order_id = 'c1000000-0000-4000-8000-000000000108'
      AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Expected durable pending booking cancellation job after guest booked Oxygen cancel';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);

DO $$
DECLARE
  v_claim jsonb;
  v_cmd uuid;
BEGIN
  v_claim := public.oxygen_booking_cancellation_background('claim', 'uc-partner', 'production', '{}'::jsonb);
  IF v_claim IS NULL OR (v_claim->>'workflowId')::uuid <> 'c1000000-0000-4000-8000-000000000308' THEN
    RAISE EXCEPTION 'Expected background claim for guest booked Oxygen job 0308, got %', v_claim;
  END IF;
  v_cmd := (v_claim->>'commandId')::uuid;
  PERFORM public.oxygen_runtime('claim', v_cmd, jsonb_build_object('commandId', v_cmd));
  PERFORM public.oxygen_runtime(
    'finish', v_cmd,
    jsonb_build_object('commandId', v_cmd, 'outcome', 'succeeded', 'stage', 'plan_required', 'state', '{}'::jsonb)
  );
  PERFORM public.oxygen_booking_cancellation_background(
    'finish', 'uc-partner', 'production',
    jsonb_build_object('workflowId', 'c1000000-0000-4000-8000-000000000308', 'outcome', 'completed')
  );
END $$;

RESET ROLE;

DO $$
DECLARE
  v_guest_oxy_status text;
BEGIN
  SELECT status INTO v_guest_oxy_status
  FROM oxygen_private.booking_cancellation_jobs
  WHERE workflow_id = 'c1000000-0000-4000-8000-000000000308';
  IF v_guest_oxy_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'Expected completed oxygen booking cancellation job for guest 0308, got %', v_guest_oxy_status;
  END IF;
END $$;

-- Regression checks:
-- 1. Paid non-external (wallet-only / manual) customer cancel persists cancellation_refund_mode='manual' and queues customer_email only.
-- 2. Guest REDVAULT cancel reverses wallet + savings and records reversed amounts in audit metadata.
-- 3. Post-cancel Oxygen booking release failure stays durably retryable and drains to completed via worker background RPC.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
DO $$
DECLARE
  v_open_order_id uuid := (public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000011','production')->>'orderId')::uuid;
BEGIN
  IF v_open_order_id IS NOT NULL THEN
    PERFORM public.cancel_order_as_customer(v_open_order_id, 'Close duplicate fixture order before regression fixtures');
  END IF;
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);

INSERT INTO public.customer_wallets(id, customer_id, merchant_id, available_balance, total_redeemed)
VALUES ('c1000000-0000-4000-8000-000000000043','c1000000-0000-4000-8000-000000000022','c1000000-0000-4000-8000-000000000011',2000,3000);
INSERT INTO public.customer_savings_goals(id, merchant_id, customer_id, product_id, variant_id, title, target_amount, current_amount, contribution_amount, contribution_frequency, start_date, maturity_date, source_mode, status, spent_at, terms_accepted_at, non_withdrawable_accepted_at)
VALUES ('c1000000-0000-4000-8000-000000000044','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000032','Guest Goal',100000,0,1000,'daily',
  (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date,
  (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date + 30,
  'manual','spent',now(),now(),now());

INSERT INTO private.uba_redvault_write_context VALUES (pg_catalog.txid_current())
ON CONFLICT DO NOTHING;

INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token, shipped_at)
VALUES
  ('c1000000-0000-4000-8000-000000000110','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-OXY-RETRY',100000,0,'NGN','unpaid','oxygen','pending','uc-tok-110',NULL),
  ('c1000000-0000-4000-8000-000000000111','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-MANUAL-PAID',15000,15000,'NGN','paid','wallet','pending','uc-tok-111',NULL),
  ('c1000000-0000-4000-8000-000000000112','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','uc-guest@example.test','UC-GUEST-RV',20000,0,'NGN','unpaid','uba_redvault','pending','uc-guest-rv-112',NULL);

INSERT INTO public.order_items(id, order_id, product_id, variant_id, name, price, quantity)
VALUES ('c1000000-0000-4000-8000-000000000212','c1000000-0000-4000-8000-000000000112','c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000032','Phone',20000,1);

DELETE FROM private.uba_redvault_write_context
WHERE transaction_id = pg_catalog.txid_current();

INSERT INTO public.customer_wallet_transactions(wallet_id, customer_id, merchant_id, type, amount, balance_after, source_type, source_id, status, description)
VALUES ('c1000000-0000-4000-8000-000000000043','c1000000-0000-4000-8000-000000000022','c1000000-0000-4000-8000-000000000011','redemption',3000,2000,'order_redemption','c1000000-0000-4000-8000-000000000112','completed','Guest RV wallet');

INSERT INTO public.customer_savings_redemptions(goal_id, merchant_id, customer_id, order_id, amount, idempotency_key, metadata)
VALUES ('c1000000-0000-4000-8000-000000000044','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','c1000000-0000-4000-8000-000000000112',4000,'uc-savings-redemption-112','{}'::jsonb);

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES ('c1000000-0000-4000-8000-000000000310','c1000000-0000-4000-8000-000000000110','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','web','production','booked',1);

INSERT INTO oxygen_private.provider_states(workflow_id, state)
VALUES ('c1000000-0000-4000-8000-000000000310','{"bookingReference":"c1000000-0000-4000-8000-000000000910","booking":{"loan_reference":"c1000000-0000-4000-8000-000000000910","product_amount":100000}}'::jsonb);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'uc-partner', 'production',
  '{"workflowId":"c1000000-0000-4000-8000-000000000310","workflowVersion":1,"bookingReference":"c1000000-0000-4000-8000-000000000910"}'::jsonb
);
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);

DO $$
BEGIN
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000111', 'No external refund') THEN
    RAISE EXCEPTION 'Wallet-only customer cancel returned false';
  END IF;
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000110', 'Release later') THEN
    RAISE EXCEPTION 'Booked Oxygen retry cancel returned false';
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub','',true);

DO $$
BEGIN
  IF NOT public.cancel_storefront_order_as_guest('c1000000-0000-4000-8000-000000000112', 'uc-guest-rv-112', 'Guest RV cancel') THEN
    RAISE EXCEPTION 'Guest REDVAULT cancel returned false';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);

DO $$
DECLARE
  v_claim jsonb;
  v_command_id uuid;
  v_claimed jsonb;
BEGIN
  PERFORM public.oxygen_booking_cancellation_background(
    'record_failure', 'uc-partner', 'production',
    jsonb_build_object('workflowId', 'c1000000-0000-4000-8000-000000000310', 'error', 'transient failure')
  );
  v_claim := public.oxygen_booking_cancellation_background('claim', 'uc-partner', 'production', '{}'::jsonb);
  IF v_claim IS NULL OR (v_claim->>'workflowId')::uuid <> 'c1000000-0000-4000-8000-000000000310' THEN
    RAISE EXCEPTION 'Expected worker claim for 0310, got %', v_claim;
  END IF;
  v_command_id := (v_claim->>'commandId')::uuid;
  v_claimed := public.oxygen_runtime('claim', v_command_id, jsonb_build_object('commandId', v_command_id));
  IF v_claimed IS NULL THEN
    RAISE EXCEPTION 'Expected runtime claim for booking cancellation command %', v_command_id;
  END IF;
  PERFORM public.oxygen_runtime(
    'finish', v_command_id,
    jsonb_build_object('commandId', v_command_id, 'outcome', 'succeeded', 'stage', 'plan_required', 'state', '{}'::jsonb)
  );
  PERFORM public.oxygen_booking_cancellation_background(
    'finish', 'uc-partner', 'production',
    jsonb_build_object('workflowId', 'c1000000-0000-4000-8000-000000000310', 'outcome', 'completed')
  );
END $$;

RESET ROLE;

DO $$
DECLARE
  v_refund_mode text;
  v_guest_wallet numeric;
  v_guest_goal numeric;
  v_audit_meta jsonb;
  v_job_status text;
  v_job_error text;
BEGIN
  SELECT cancellation_refund_mode INTO v_refund_mode
  FROM public.orders WHERE id = 'c1000000-0000-4000-8000-000000000111';
  IF v_refund_mode IS DISTINCT FROM 'manual' THEN
    RAISE EXCEPTION 'Expected cancellation_refund_mode=manual for wallet-only cancel, got %', v_refund_mode;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.order_cancellation_side_effects
    WHERE order_id = 'c1000000-0000-4000-8000-000000000111' AND step = 'customer_email'
  ) OR EXISTS (
    SELECT 1 FROM public.order_cancellation_side_effects
    WHERE order_id = 'c1000000-0000-4000-8000-000000000111' AND step = 'refund'
  ) THEN
    RAISE EXCEPTION 'Expected customer_email-only side effect for wallet-only cancel';
  END IF;

  SELECT available_balance INTO v_guest_wallet
  FROM public.customer_wallets WHERE id = 'c1000000-0000-4000-8000-000000000043';
  IF v_guest_wallet <> 5000 THEN
    RAISE EXCEPTION 'Expected guest REDVAULT wallet balance 5000, got %', v_guest_wallet;
  END IF;
  SELECT current_amount INTO v_guest_goal
  FROM public.customer_savings_goals WHERE id = 'c1000000-0000-4000-8000-000000000044';
  IF v_guest_goal <> 4000 THEN
    RAISE EXCEPTION 'Expected guest REDVAULT savings 4000, got %', v_guest_goal;
  END IF;
  SELECT metadata INTO v_audit_meta
  FROM public.order_audit_events
  WHERE order_id = 'c1000000-0000-4000-8000-000000000112'
    AND metadata->>'operation' = 'redvault_guest_order_cancellation'
  LIMIT 1;
  IF COALESCE((v_audit_meta->>'wallet_reversed')::numeric, 0) <> 3000
     OR COALESCE((v_audit_meta->>'savings_reversed')::numeric, 0) <> 4000 THEN
    RAISE EXCEPTION 'Expected reversed amounts in guest REDVAULT audit metadata, got %', v_audit_meta;
  END IF;

  SELECT status, last_error INTO v_job_status, v_job_error
  FROM oxygen_private.booking_cancellation_jobs
  WHERE workflow_id = 'c1000000-0000-4000-8000-000000000310';
  IF v_job_status IS DISTINCT FROM 'completed' OR v_job_error IS NOT NULL THEN
    RAISE EXCEPTION 'Expected completed oxygen booking cancellation job for 0310, got status=% error=%', v_job_status, v_job_error;
  END IF;
END $$;

UPDATE oxygen_private.booking_cancellation_jobs
   SET status = 'pending',
       attempts = 12,
       next_retry_at = pg_catalog.now() - interval '1 minute',
       last_error = NULL
 WHERE workflow_id = 'c1000000-0000-4000-8000-000000000309';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);

DO $$
DECLARE
  v_claim jsonb;
BEGIN
  v_claim := public.oxygen_booking_cancellation_background('claim', 'uc-partner', 'production', '{}'::jsonb);
  IF v_claim IS NOT NULL THEN
    RAISE EXCEPTION 'Expected no remaining pending claims after sweeping exhausted job 0309, got %', v_claim;
  END IF;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_job_status text;
  v_job_error text;
BEGIN
  SELECT status, last_error INTO v_job_status, v_job_error
  FROM oxygen_private.booking_cancellation_jobs
  WHERE workflow_id = 'c1000000-0000-4000-8000-000000000309';
  IF v_job_status IS DISTINCT FROM 'exhausted' OR v_job_error IS DISTINCT FROM 'booking_cancellation_claim_abandoned' THEN
    RAISE EXCEPTION 'Expected abandoned final claim for 0309 to sweep to exhausted, got status=% error=%', v_job_status, v_job_error;
  END IF;
END $$;

-- 4. Stale executing cancel_booking command (< 12 attempts) must recover to indeterminate/reconciliation_required/exhausted,
--    and stale unclaimed queued cancel_booking command must fail so the retry job can enqueue a replacement.
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token)
VALUES
  ('c1000000-0000-4000-8000-000000000113','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-OXY-STALE-EXEC',100000,0,'NGN','unpaid','oxygen','pending','uc-tok-113'),
  ('c1000000-0000-4000-8000-000000000114','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-OXY-STALE-QUEUED',100000,0,'NGN','unpaid','oxygen','pending','uc-tok-114');

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES
  ('c1000000-0000-4000-8000-000000000313','c1000000-0000-4000-8000-000000000113','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','web','production','booked',1),
  ('c1000000-0000-4000-8000-000000000314','c1000000-0000-4000-8000-000000000114','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','web','production','booked',1);

INSERT INTO oxygen_private.provider_states(workflow_id, state)
VALUES
  ('c1000000-0000-4000-8000-000000000313','{"bookingReference":"c1000000-0000-4000-8000-000000000913","booking":{"loan_reference":"c1000000-0000-4000-8000-000000000913","product_amount":100000}}'::jsonb),
  ('c1000000-0000-4000-8000-000000000314','{"bookingReference":"c1000000-0000-4000-8000-000000000914","booking":{"loan_reference":"c1000000-0000-4000-8000-000000000914","product_amount":100000}}'::jsonb);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'uc-partner', 'production',
  '{"workflowId":"c1000000-0000-4000-8000-000000000313","workflowVersion":1,"bookingReference":"c1000000-0000-4000-8000-000000000913"}'::jsonb
);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'uc-partner', 'production',
  '{"workflowId":"c1000000-0000-4000-8000-000000000314","workflowVersion":1,"bookingReference":"c1000000-0000-4000-8000-000000000914"}'::jsonb
);
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
DO $$
BEGIN
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000113', 'Crash executing') THEN
    RAISE EXCEPTION 'Cancel 0113 returned false';
  END IF;
  IF NOT public.cancel_order_as_customer('c1000000-0000-4000-8000-000000000114', 'Crash queued') THEN
    RAISE EXCEPTION 'Cancel 0114 returned false';
  END IF;
  -- Simulate immediate route crash right after enqueue (leaving j.command_id IS NULL, c.status = 'queued')
  PERFORM public.oxygen_runtime('enqueue', 'c1000000-0000-4000-8000-000000000314', '{"version":1,"idempotencyKey":"c1000000-0000-4000-8000-000000000414","command":{"action":"cancel_booking"}}'::jsonb);
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
-- Worker claims 0313, moves its cancel_booking command to executing, then crashes
DO $$
DECLARE
  v_claim jsonb;
  v_cmd uuid;
BEGIN
  v_claim := public.oxygen_booking_cancellation_background('claim', 'uc-partner', 'production', '{}'::jsonb);
  IF v_claim IS NULL OR (v_claim->>'workflowId')::uuid <> 'c1000000-0000-4000-8000-000000000313' THEN
    RAISE EXCEPTION 'Expected claim on 0313 before crash, got %', v_claim;
  END IF;
  v_cmd := (v_claim->>'commandId')::uuid;
  PERFORM public.oxygen_runtime('claim', v_cmd, jsonb_build_object('commandId', v_cmd));
END $$;

RESET ROLE;

UPDATE oxygen_private.commands
   SET started_at = pg_catalog.clock_timestamp() - interval '4 minutes'
 WHERE workflow_id = 'c1000000-0000-4000-8000-000000000313'
   AND status = 'executing';

UPDATE oxygen_private.commands
   SET created_at = pg_catalog.clock_timestamp() - interval '3 minutes'
 WHERE workflow_id = 'c1000000-0000-4000-8000-000000000314'
   AND status = 'queued';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);

DO $$
DECLARE
  v_next jsonb;
BEGIN
  v_next := public.oxygen_booking_cancellation_background('claim', 'uc-partner', 'production', '{}'::jsonb);
  IF v_next IS NULL OR (v_next->>'workflowId')::uuid <> 'c1000000-0000-4000-8000-000000000314' THEN
    RAISE EXCEPTION 'Expected stale recovery on 0313 + replacement claim on 0314, got %', v_next;
  END IF;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_cmd_status text;
  v_wf_stage text;
  v_job_status text;
  v_job_error text;
  v_queued_old_status text;
BEGIN
  SELECT c.status INTO v_cmd_status
  FROM oxygen_private.commands c
  WHERE c.workflow_id = 'c1000000-0000-4000-8000-000000000313'
    AND c.command->>'action' = 'cancel_booking';
  SELECT w.stage INTO v_wf_stage
  FROM public.oxygen_workflows w WHERE w.id = 'c1000000-0000-4000-8000-000000000313';
  SELECT j.status, j.last_error INTO v_job_status, v_job_error
  FROM oxygen_private.booking_cancellation_jobs j WHERE j.workflow_id = 'c1000000-0000-4000-8000-000000000313';
  IF v_cmd_status IS DISTINCT FROM 'indeterminate'
     OR v_wf_stage IS DISTINCT FROM 'reconciliation_required'
     OR v_job_status IS DISTINCT FROM 'exhausted'
     OR v_job_error IS DISTINCT FROM 'booking_cancellation_claim_interrupted' THEN
    RAISE EXCEPTION 'Unexpected stale executing recovery state cmd=% stage=% job=% err=%', v_cmd_status, v_wf_stage, v_job_status, v_job_error;
  END IF;

  SELECT c.status INTO v_queued_old_status
  FROM oxygen_private.commands c
  WHERE c.workflow_id = 'c1000000-0000-4000-8000-000000000314'
    AND c.idempotency_key = 'c1000000-0000-4000-8000-000000000414';
  IF v_queued_old_status IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'Expected stale unclaimed queued command to be retired to failed, got %', v_queued_old_status;
  END IF;
END $$;

-- 5. Environment scoping between staging open Oxygen checkout and production open Oxygen checkout.
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token)
VALUES ('c1000000-0000-4000-8000-000000000115','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-OXY-STAGING',25000,0,'NGN','unpaid','oxygen','pending','uc-tok-115');

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES ('c1000000-0000-4000-8000-000000000315','c1000000-0000-4000-8000-000000000115','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','web','staging','booked',1);

DO $$
DECLARE
  v_prod_order_id uuid;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', 'c1000000-0000-4000-8000-000000000002',
      'role', 'authenticated',
      'storefront_order_context', 'route',
      'storefront_order_merchant_id', 'c1000000-0000-4000-8000-000000000011'
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);

  IF (public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000011','staging')->>'orderId')::uuid IS DISTINCT FROM 'c1000000-0000-4000-8000-000000000115' THEN
    RAISE EXCEPTION 'Expected staging get_open_oxygen_checkout_order to see 0115';
  END IF;
  IF public.get_open_oxygen_checkout_order('c1000000-0000-4000-8000-000000000011','production') IS NOT NULL THEN
    RAISE EXCEPTION 'Staging open Oxygen order must NOT surface under production get_open_oxygen_checkout_order';
  END IF;

  -- Creating a production Oxygen order while staging 0115 is open must succeed.
  SELECT t.id INTO v_prod_order_id
  FROM private.create_storefront_order(
    p_merchant_id := 'c1000000-0000-4000-8000-000000000011',
    p_customer_email := 'uc-customer@example.test',
    p_customer_name := 'Ada Lovelace',
    p_items := '[{"product_id":"c1000000-0000-4000-8000-000000000033","quantity":1,"price":25000,"name":"Charger"}]'::jsonb,
    p_payment_method := 'oxygen',
    p_payment_status := 'unpaid',
    p_user_id := 'c1000000-0000-4000-8000-000000000002',
    p_expected_total := 25000
  ) t;
  IF v_prod_order_id IS NULL THEN
    RAISE EXCEPTION 'Expected production Oxygen order creation to succeed alongside staging order';
  END IF;

  -- Explicitly targeting staging via GUC must still reject duplicate staging Oxygen order.
  PERFORM set_config('baci.oxygen_environment', 'staging', true);
  BEGIN
    PERFORM private.create_storefront_order(
      p_merchant_id := 'c1000000-0000-4000-8000-000000000011',
      p_customer_email := 'uc-customer@example.test',
      p_customer_name := 'Ada Lovelace',
      p_items := '[{"product_id":"c1000000-0000-4000-8000-000000000033","quantity":1,"price":25000,"name":"Charger"}]'::jsonb,
      p_payment_method := 'oxygen',
      p_payment_status := 'unpaid',
      p_user_id := 'c1000000-0000-4000-8000-000000000002',
      p_expected_total := 25000
    );
    RAISE EXCEPTION 'Staging duplicate open Oxygen order must still be rejected in staging environment';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'duplicate_open_oxygen_order' THEN RAISE; END IF;
  END;

  PERFORM set_config('baci.oxygen_environment', '', true);
  PERFORM set_config('baci.storefront_order_replay_context','',true);
  PERFORM set_config('request.jwt.claims','',true);
  PERFORM set_config('request.jwt.claim.role','',true);
END $$;

-- 6. Guest tracking-token pending release probe + orderId-scoped worker claim.
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
INSERT INTO public.customers(id, merchant_id, user_id, first_name, last_name, email)
VALUES ('c1000000-0000-4000-8000-000000000023','c1000000-0000-4000-8000-000000000011',NULL,'Guest','Oxygen','uc-guest-oxy@example.test');

INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token)
VALUES
  ('c1000000-0000-4000-8000-000000000116','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000023','uc-guest-oxy@example.test','UC-OXY-GUEST-1',100000,0,'NGN','unpaid','oxygen','pending','uc-tok-116'),
  ('c1000000-0000-4000-8000-000000000117','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000023','uc-guest-oxy@example.test','UC-OXY-GUEST-2',100000,0,'NGN','unpaid','oxygen','pending','uc-tok-117');

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES
  ('c1000000-0000-4000-8000-000000000316','c1000000-0000-4000-8000-000000000116','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000023','web','production','booked',1),
  ('c1000000-0000-4000-8000-000000000317','c1000000-0000-4000-8000-000000000117','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000023','web','production','approval_required',1);

INSERT INTO oxygen_private.provider_states(workflow_id, state)
VALUES
  ('c1000000-0000-4000-8000-000000000316','{"bookingReference":"c1000000-0000-4000-8000-000000000916","booking":{"loan_reference":"c1000000-0000-4000-8000-000000000916","product_amount":100000}}'::jsonb),
  ('c1000000-0000-4000-8000-000000000317','{"bookingReference":"c1000000-0000-4000-8000-000000000917","booking":{"loan_reference":"c1000000-0000-4000-8000-000000000917","product_amount":100000}}'::jsonb);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'uc-partner', 'production',
  '{"workflowId":"c1000000-0000-4000-8000-000000000316","workflowVersion":1,"bookingReference":"c1000000-0000-4000-8000-000000000916"}'::jsonb
);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'uc-partner', 'production',
  '{"workflowId":"c1000000-0000-4000-8000-000000000317","workflowVersion":1,"bookingReference":"c1000000-0000-4000-8000-000000000917"}'::jsonb
);
RESET ROLE;

SET LOCAL ROLE anon;
DO $$
BEGIN
  IF public.guest_oxygen_booked_workflow_id('c1000000-0000-4000-8000-000000000116','uc-tok-116') IS DISTINCT FROM 'c1000000-0000-4000-8000-000000000316'::uuid THEN
    RAISE EXCEPTION 'Uncancelled booked guest Oxygen order 0116 must return booked workflow id';
  END IF;
  IF public.guest_oxygen_booked_workflow_id('c1000000-0000-4000-8000-000000000116','wrong-token') IS NOT NULL
     OR public.guest_oxygen_booked_workflow_id('c1000000-0000-4000-8000-000000000116','') IS NOT NULL THEN
    RAISE EXCEPTION 'guest_oxygen_booked_workflow_id must fail closed on invalid/empty tracking token';
  END IF;
  IF public.guest_order_has_pending_oxygen_release('c1000000-0000-4000-8000-000000000116','uc-tok-116') THEN
    RAISE EXCEPTION 'Uncancelled guest Oxygen order 0116 must report false before cancellation';
  END IF;
  IF NOT public.cancel_storefront_order_as_guest('c1000000-0000-4000-8000-000000000116','uc-tok-116','Guest switched lane') THEN
    RAISE EXCEPTION 'Guest cancel 0116 returned false';
  END IF;
  IF public.guest_oxygen_booked_workflow_id('c1000000-0000-4000-8000-000000000116','uc-tok-116') IS NOT NULL THEN
    RAISE EXCEPTION 'Cancelled guest Oxygen order 0116 must no longer return booked workflow id';
  END IF;
  IF NOT public.cancel_storefront_order_as_guest('c1000000-0000-4000-8000-000000000117','uc-tok-117','Guest switched lane 2') THEN
    RAISE EXCEPTION 'Guest cancel 0117 returned false';
  END IF;
  IF NOT public.guest_order_has_pending_oxygen_release('c1000000-0000-4000-8000-000000000116','uc-tok-116') THEN
    RAISE EXCEPTION 'Cancelled booked guest Oxygen order 0116 must report pending release';
  END IF;
  IF public.guest_order_has_pending_oxygen_release('c1000000-0000-4000-8000-000000000116','wrong-token') THEN
    RAISE EXCEPTION 'Wrong tracking token must fail closed to false';
  END IF;
  IF public.guest_order_has_pending_oxygen_release('c1000000-0000-4000-8000-000000000116','') THEN
    RAISE EXCEPTION 'Empty tracking token must fail closed to false';
  END IF;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
DO $$
DECLARE
  v_claim jsonb;
BEGIN
  IF public.oxygen_booking_cancellation_background('claim','uc-partner','production','{"orderId":"not-a-uuid"}'::jsonb) IS NOT NULL THEN
    RAISE EXCEPTION 'Invalid orderId filter must fail closed to NULL';
  END IF;
  v_claim := public.oxygen_booking_cancellation_background('claim','uc-partner','production',jsonb_build_object('orderId','c1000000-0000-4000-8000-000000000117'));
  IF v_claim IS NULL OR (v_claim->>'orderId')::uuid <> 'c1000000-0000-4000-8000-000000000117' THEN
    RAISE EXCEPTION 'Expected orderId-scoped claim on 0117, got %', v_claim;
  END IF;
  PERFORM public.oxygen_booking_cancellation_background('finish','uc-partner','production',jsonb_build_object('workflowId',v_claim->>'workflowId','outcome','completed'));
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$
BEGIN
  IF public.guest_order_has_pending_oxygen_release('c1000000-0000-4000-8000-000000000117','uc-tok-117') THEN
    RAISE EXCEPTION 'Completed release for 0117 must no longer report pending';
  END IF;
  IF NOT public.guest_order_has_pending_oxygen_release('c1000000-0000-4000-8000-000000000116','uc-tok-116') THEN
    RAISE EXCEPTION 'Unclaimed order 0116 must remain pending when worker scoped to 0117';
  END IF;
END $$;
RESET ROLE;

-- 7. Disbursed / completed non-Oxygen BNPL orders (credit_direct, credpal, klump)
--    must block customer self-cancellation until a lender cancellation is wired.
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token)
VALUES
  ('c1000000-0000-4000-8000-000000000118','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-CD-PAID',100000,100000,'NGN','paid','credit_direct','pending','uc-tok-118'),
  ('c1000000-0000-4000-8000-000000000119','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-CREDPAL-TX',100000,0,'NGN','pending','credpal','pending','uc-tok-119'),
  ('c1000000-0000-4000-8000-000000000120','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-KLUMP-PARTIAL',100000,25000,'NGN','partially_paid','klump','pending','uc-tok-120');

INSERT INTO public.transactions(order_id, merchant_id, transaction_type, amount, currency, gateway, gateway_reference, status)
VALUES
  ('c1000000-0000-4000-8000-000000000118','c1000000-0000-4000-8000-000000000011','payment',100000,'NGN','credit_direct','ref-uc-118','completed'),
  ('c1000000-0000-4000-8000-000000000119','c1000000-0000-4000-8000-000000000011','payment',100000,'NGN','credpal','ref-uc-119','completed');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
DO $$
DECLARE
  v_id uuid;
BEGIN
  FOREACH v_id IN ARRAY ARRAY[
    'c1000000-0000-4000-8000-000000000118'::uuid,
    'c1000000-0000-4000-8000-000000000119'::uuid,
    'c1000000-0000-4000-8000-000000000120'::uuid
  ] LOOP
    IF public.customer_order_can_cancel(v_id) THEN
      RAISE EXCEPTION 'Disbursed/funded BNPL order % must NOT report cancellable', v_id;
    END IF;
    BEGIN
      PERFORM public.cancel_order_as_customer(v_id, 'Should fail');
      RAISE EXCEPTION 'Disbursed/funded BNPL order % should have rejected cancellation', v_id;
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM <> 'order_not_cancellable' THEN RAISE; END IF;
    END;
  END LOOP;
END $$;
RESET ROLE;

-- 8. Muse 6249304323 regressions:
--    (a) partially_paid booked Oxygen orders must block cancellation cleanly instead of orphaning the booking
--    (b) settled-amendment partially_paid orders with amount_paid <> total must verify funding match
--    (c) duplicate open guest Oxygen orders via create_storefront_order must be rejected
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
INSERT INTO public.orders(id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token)
VALUES
  ('c1000000-0000-4000-8000-000000000121','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-OXY-PARTIAL-BOOKED',100000,10000,'NGN','partially_paid','oxygen','pending','uc-tok-121'),
  ('c1000000-0000-4000-8000-000000000122','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-AMEND-PARTIAL',100000,50000,'NGN','partially_paid','paystack','pending','uc-tok-122');

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES ('c1000000-0000-4000-8000-000000000321','c1000000-0000-4000-8000-000000000121','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','web','production','booked',1);

INSERT INTO private.paid_order_amendments(
  merchant_id, order_id, actor_id, idempotency_key, request_payload, config_version,
  settlement_route, state, hold_fulfillment, balance_due_minor, refund_owed_minor
) VALUES (
  'c1000000-0000-4000-8000-000000000011',
  'c1000000-0000-4000-8000-000000000122',
  'c1000000-0000-4000-8000-000000000001',
  'uc-amend-partial-122',
  '{}'::jsonb,
  1,
  'paystack_integration_wallet',
  'settled',
  false,
  0,
  0
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
DO $$
DECLARE
  v_id uuid;
BEGIN
  FOREACH v_id IN ARRAY ARRAY[
    'c1000000-0000-4000-8000-000000000121'::uuid,
    'c1000000-0000-4000-8000-000000000122'::uuid
  ] LOOP
    IF public.customer_order_can_cancel(v_id) THEN
      RAISE EXCEPTION 'Order % must NOT report cancellable', v_id;
    END IF;
    BEGIN
      PERFORM public.cancel_order_as_customer(v_id, 'Should fail');
      RAISE EXCEPTION 'Order % should have rejected cancellation', v_id;
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM <> 'order_not_cancellable' THEN RAISE; END IF;
    END;
  END LOOP;
END $$;
RESET ROLE;

DO $$
DECLARE
  v_guest_order_1 uuid;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'role', 'anon',
      'storefront_order_context', 'route',
      'storefront_order_merchant_id', 'c1000000-0000-4000-8000-000000000011'
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);

  SELECT t.id INTO v_guest_order_1
  FROM private.create_storefront_order(
    p_merchant_id := 'c1000000-0000-4000-8000-000000000011',
    p_customer_email := 'guest-dup@example.test',
    p_customer_name := 'Guest Dup',
    p_items := '[{"product_id":"c1000000-0000-4000-8000-000000000033","quantity":1,"price":25000,"name":"Charger"}]'::jsonb,
    p_payment_method := 'oxygen',
    p_payment_status := 'unpaid',
    p_user_id := NULL,
    p_expected_total := 25000
  ) t;
  IF v_guest_order_1 IS NULL THEN
    RAISE EXCEPTION 'Expected first guest Oxygen order creation to succeed';
  END IF;

  BEGIN
    PERFORM private.create_storefront_order(
      p_merchant_id := 'c1000000-0000-4000-8000-000000000011',
      p_customer_email := '  GUEST-DUP@example.test ',
      p_customer_name := 'Guest Dup',
      p_items := '[{"product_id":"c1000000-0000-4000-8000-000000000033","quantity":1,"price":25000,"name":"Charger"}]'::jsonb,
      p_payment_method := 'oxygen',
      p_payment_status := 'unpaid',
      p_user_id := NULL,
      p_expected_total := 25000
    );
    RAISE EXCEPTION 'Duplicate open guest Oxygen order should have been rejected';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'duplicate_open_oxygen_order' THEN RAISE; END IF;
  END;

  PERFORM set_config('baci.storefront_order_replay_context', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
END $$;

-- 9. Poison booking-cancellation job must back off cleanly instead of starving healthy jobs,
--    and non-create_storefront_order route inserts must also enforce duplicate_open_oxygen_order.
DO $$
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'role', 'anon',
      'storefront_order_context', 'route',
      'storefront_order_merchant_id', 'c1000000-0000-4000-8000-000000000011'
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);

  BEGIN
    INSERT INTO public.orders(
      id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token
    ) VALUES (
      'c1000000-0000-4000-8000-000000000199',
      'c1000000-0000-4000-8000-000000000011',
      'c1000000-0000-4000-8000-000000000023',
      'guest-dup@example.test',
      'UC-OXY-DIRECT-DUP',
      25000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'uc-tok-199'
    );
    RAISE EXCEPTION 'Direct route insert bypassing create_storefront_order should reject duplicate open guest Oxygen order';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'duplicate_open_oxygen_order' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
END $$;

-- Role-only check (WITHOUT storefront_order_context or replay_context):
-- uses merchant sub so enforce_storefront_order_route_context permits the
-- direct authenticated insert and trg_guard_duplicate_open_oxygen_checkout_order runs.
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'role', 'authenticated',
    'sub', 'c1000000-0000-4000-8000-000000000001'
  )::text,
  true
);
SELECT set_config('request.jwt.claim.sub', 'c1000000-0000-4000-8000-000000000001', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.orders(
      id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token
    ) VALUES (
      'c1000000-0000-4000-8000-000000000200',
      'c1000000-0000-4000-8000-000000000011',
      'c1000000-0000-4000-8000-000000000021',
      'uc-customer@example.test',
      'UC-OXY-ROLE-ONLY-DUP',
      25000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'uc-tok-200'
    );
    RAISE EXCEPTION 'Authenticated role-only insert without route/replay context should reject duplicate open Oxygen order';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'duplicate_open_oxygen_order' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
SELECT set_config('request.jwt.claim.role', '', true);

ROLLBACK;
