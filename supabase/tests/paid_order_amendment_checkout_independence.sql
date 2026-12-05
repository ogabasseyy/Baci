\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  merchant uuid := gen_random_uuid();
  checkout_order uuid;
  paid_order uuid := gen_random_uuid();
  payment_transaction uuid;
  reference text;
  gateway text;
  proof text := 'synthetic-checkout-independence-proof';
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at)
  VALUES (owner_id,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
    'fixture-checkout-independence@example.invalid',now(),now());
  INSERT INTO public.merchants(id,user_id,email,business_name,slug)
  VALUES (merchant,owner_id,'fixture-checkout-independence@example.invalid',
    'Checkout independence fixture','fixture-checkout-independence');
  INSERT INTO private.paid_order_amendment_config(merchant_id,version,enabled,scenarios)
  VALUES (merchant,1,true,ARRAY['verified_funds:credit_direct:serialized_variant:equal']);

  FOREACH gateway IN ARRAY ARRAY[
    'paystack_dva','paystack_bank_transfer','paystack_no_subaccount','paystack',
    'korapay','credit_direct','klump','juicyway'
  ] LOOP
    checkout_order := gen_random_uuid();
    reference := 'BAC-' || upper(substr(replace(checkout_order::text,'-',''),1,12));
    INSERT INTO public.orders(id,merchant_id,order_number,source,currency,payment_status,
      shipping_status,total,subtotal,amount_paid,tracking_token,customer_email)
    VALUES (checkout_order,merchant,checkout_order::text,'online_store','NGN','unpaid',
      'pending',1000,1000,0,proof,'fixture-shopper@example.invalid');

    PERFORM set_config('request.jwt.claim.role','anon',true);
    IF public.claim_checkout_for_paid_order_amendment(
      checkout_order,proof,gateway,reference,'NGN',100000
    ) IS DISTINCT FROM 'untracked' THEN
      RAISE EXCEPTION 'Change items enrollment changed ordinary checkout for %', gateway;
    END IF;
    IF EXISTS (SELECT 1 FROM private.paid_order_checkout_claims WHERE order_id = checkout_order)
      OR EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_bindings WHERE order_id = checkout_order) THEN
      RAISE EXCEPTION 'Change items enrollment created an ordinary checkout claim for %', gateway;
    END IF;

    PERFORM set_config('request.jwt.claim.role','service_role',true);
    payment_transaction := public.create_payment_transaction(merchant,checkout_order,1000,'NGN',
      CASE WHEN gateway LIKE 'paystack%' THEN 'paystack' ELSE gateway END,
      reference,0,1000,'fixture-shopper@example.invalid','Synthetic shopper');
    IF NOT EXISTS (SELECT 1 FROM public.transactions
      WHERE id = payment_transaction AND order_id = checkout_order AND status = 'pending') THEN
      RAISE EXCEPTION 'Ordinary checkout could not start a payment for %', gateway;
    END IF;
  END LOOP;

  -- An amendment-only configuration must not broaden payment initiation on a paid order.
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO public.orders(id,merchant_id,order_number,source,currency,payment_status,
    shipping_status,total,subtotal,amount_paid,tracking_token,customer_email)
  VALUES (paid_order,merchant,paid_order::text,'online_store','NGN','paid',
    'pending',1000,1000,0,proof,'fixture-shopper@example.invalid');
  BEGIN
    PERFORM public.create_payment_transaction(merchant,paid_order,1000,'NGN','paystack',
      'BAC-PAIDFIXTURE1',0,1000,'fixture-shopper@example.invalid','Synthetic shopper');
    RAISE EXCEPTION 'Change items enrollment let checkout charge an already paid order';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amount_invalid' THEN RAISE; END IF;
  END;
END;
$$;
ROLLBACK;
