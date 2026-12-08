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
VALUES ('c1000000-0000-4000-8000-000000000042','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000032','Device Goal',100000,0,1000,'daily',current_date,current_date + 30,'manual','spent',now(),now(),now());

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
  -- 8. Guest booked Oxygen order (tracking token must NOT expose can_cancel=true!)
  ('c1000000-0000-4000-8000-000000000108','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','uc-guest@example.test','UC-GUEST-OXY-BOOKED',100000,0,'NGN','unpaid','oxygen','pending','uc-guest-tok-108',NULL);

INSERT INTO oxygen_private.partner_workers(partner_reference, worker_user_id)
VALUES ('uc-partner','c1000000-0000-4000-8000-000000000001');

INSERT INTO oxygen_private.runtime_bindings(merchant_id, worker_user_id, partner_reference, merchant_reference, environment, enabled)
VALUES ('c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000001','uc-partner','uc-merch-ref','production',true);

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, created_channel, environment, stage, version)
VALUES
  ('c1000000-0000-4000-8000-000000000308','c1000000-0000-4000-8000-000000000108','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','web','production','booked',1);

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
  IF v_can_guest_booked IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Token tracking lookup must NOT expose can_cancel=true on booked Oxygen order, got %', v_can_guest_booked;
  END IF;

  PERFORM set_config('request.jwt.claims','',true);
  PERFORM set_config('request.jwt.claim.role','',true);
END $$;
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
  SELECT actor_type INTO v_actor_type FROM public.customer_savings_events WHERE goal_id = 'c1000000-0000-4000-8000-000000000042' LIMIT 1;
  IF v_actor_type <> 'customer' THEN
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
VALUES ('c1000000-0000-4000-8000-000000000044','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000022','c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000032','Guest Goal',100000,0,1000,'daily',current_date,current_date + 30,'manual','spent',now(),now(),now());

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

ROLLBACK;
