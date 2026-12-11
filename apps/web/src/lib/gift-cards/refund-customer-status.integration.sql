-- Run after wallet-orders.fixture.sql, the gift card migrations, and a
-- synthetic auth.users table on a disposable PostgreSQL database.
BEGIN;

INSERT INTO auth.users (id, email, email_confirmed_at)
VALUES ('10000000-0000-4000-8000-000000000001', 'buyer@example.test', now());
INSERT INTO vault.decrypted_secrets VALUES
  ('gift_card_petrock_pilot_order_id', '50000000-0000-4000-8000-000000000001:3633:750000');
INSERT INTO public.merchants VALUES ('20000000-0000-4000-8000-000000000001', 'ogabassey');
INSERT INTO public.customers VALUES
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');
INSERT INTO public.customer_wallets (id, customer_id, merchant_id, available_balance, total_redeemed)
VALUES ('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',250,7500);
INSERT INTO public.customer_wallet_transactions (id,wallet_id,customer_id,merchant_id,type,amount,source_type,source_id,status)
VALUES ('40000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','redemption',7500,'gift_card_order','50000000-0000-4000-8000-000000000001','completed');
INSERT INTO public.gift_card_wallet_orders (id,merchant_id,customer_id,product_id,amount_kobo,wallet_transaction_id,status,provider_order_id)
VALUES ('50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','3633',750000,'40000000-0000-4000-8000-000000000001','submitted','supplier-rejected');

DO $$
DECLARE v_order uuid := '50000000-0000-4000-8000-000000000001';
BEGIN
  IF has_function_privilege('anon', 'public.read_customer_gift_card_order(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_gift_card_refund_email(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.finish_gift_card_refund_email(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Refund functions expose an unintended role';
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  IF EXISTS (SELECT FROM public.read_customer_gift_card_order(v_order)) THEN
    RAISE EXCEPTION 'Foreign buyer can read the gift card order';
  END IF;
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  IF (SELECT status FROM public.read_customer_gift_card_order(v_order)) IS DISTINCT FROM 'processing' THEN
    RAISE EXCEPTION 'Buyer cannot see their processing order';
  END IF;

  SET LOCAL ROLE gift_card_petrock_worker;
  IF NOT public.capture_gift_card_petrock_result(v_order,'supplier-rejected','reject','v1.iv.tag.cipher')
     OR public.capture_gift_card_petrock_result(v_order,'supplier-rejected','reject','v1.iv.tag.cipher') THEN
    RAISE EXCEPTION 'Expected one refund on duplicate supplier rejection';
  END IF;
  IF (SELECT recipient FROM public.claim_gift_card_refund_email(v_order)) IS DISTINCT FROM 'buyer@example.test'
     OR EXISTS (SELECT FROM public.claim_gift_card_refund_email(v_order)) THEN
    RAISE EXCEPTION 'Refund email was not bound to one confirmed buyer and claim';
  END IF;
  PERFORM public.finish_gift_card_refund_email(v_order,'sent');
  IF EXISTS (SELECT FROM public.claim_gift_card_refund_email(v_order)) THEN
    RAISE EXCEPTION 'Sent email can be claimed again';
  END IF;

  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT FROM public.read_customer_gift_card_order(v_order) WHERE status = 'refunded' AND amount_kobo = 750000) THEN
    RAISE EXCEPTION 'Buyer cannot see their full wallet refund';
  END IF;
  RESET ROLE;
  IF (SELECT available_balance FROM public.customer_wallets) IS DISTINCT FROM 7750.00
     OR (SELECT count(*) FROM public.customer_wallet_transactions WHERE type = 'refund' AND source_id = v_order) <> 1 THEN
    RAISE EXCEPTION 'Expected one full wallet credit';
  END IF;
END;
$$;

ROLLBACK;
