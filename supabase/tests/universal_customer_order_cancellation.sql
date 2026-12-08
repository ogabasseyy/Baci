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
VALUES ('c1000000-0000-4000-8000-000000000031','c1000000-0000-4000-8000-000000000011','Phone',100000,'active',true,true,'serialized_strict',0);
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
  ('c1000000-0000-4000-8000-000000000107','c1000000-0000-4000-8000-000000000011','c1000000-0000-4000-8000-000000000021','uc-customer@example.test','UC-CD',100000,0,'NGN','pending','credit_direct','pending','uc-tok-107',NULL);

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
  ) THEN
    RAISE EXCEPTION 'Expected refund side effect queued for paid paystack customer cancel';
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

ROLLBACK;
