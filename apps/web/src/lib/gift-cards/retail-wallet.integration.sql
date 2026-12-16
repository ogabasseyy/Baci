-- Disposable PostgreSQL and synthetic balances only.
BEGIN;

INSERT INTO vault.decrypted_secrets VALUES ('gift_card_wallet_quote_hmac', repeat('q', 48));
INSERT INTO public.merchants VALUES ('20000000-0000-4000-8000-000000000001', 'ogabassey');
INSERT INTO public.customers VALUES
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001');
INSERT INTO auth.users (id, email, email_confirmed_at)
VALUES ('10000000-0000-4000-8000-000000000001', 'fixture@example.test', now());
INSERT INTO public.customer_wallets (id, customer_id, merchant_id, available_balance, total_redeemed)
VALUES ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',9000,0);

DO $$
DECLARE
  v_order uuid := '50000000-0000-4000-8000-000000000111';
  v_payload jsonb;
  v_signature text;
  v_display_signature text;
  v_signature_unlisted text;
  v_unlisted jsonb;
  v_order_status text;
BEGIN
  v_payload := jsonb_build_object(
    'id', v_order, 'merchantId', '20000000-0000-4000-8000-000000000001',
    'userId', '10000000-0000-4000-8000-000000000001', 'cardId', '2376',
    'checkoutScope', 'retail', 'totalKobo', 700000, 'supplierUsdCents', 535,
    'expiresAt', floor(extract(epoch FROM clock_timestamp()) * 1000) + 55000
  );
  v_unlisted := v_payload || jsonb_build_object('cardId','4009');
  v_signature := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || v_payload::text, repeat('q',48), 'sha256'),'hex');
  v_signature_unlisted := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || v_unlisted::text, repeat('q',48), 'sha256'),'hex');

  PERFORM set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(v_payload::text, v_signature);
    RAISE EXCEPTION 'Disabled checkout was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN RESET ROLE; END;
  IF (SELECT available_balance FROM public.customer_wallets) <> 9000
     OR EXISTS (SELECT FROM public.gift_card_wallet_orders) THEN
    RAISE EXCEPTION 'Disabled checkout mutated the wallet or recorded an order';
  END IF;

  INSERT INTO vault.decrypted_secrets VALUES ('gift_card_public_checkout_enabled', 'true');
  v_display_signature := encode(extensions.hmac('baci:gift-card-retail-display:v1' || chr(10) || v_payload::text, repeat('q',48), 'sha256'),'hex');
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(v_payload::text, v_display_signature);
    RAISE EXCEPTION 'The displayed price proof could debit the wallet';
  EXCEPTION WHEN invalid_parameter_value THEN RESET ROLE; END;
  IF (SELECT available_balance FROM public.customer_wallets) <> 9000
     OR EXISTS (SELECT FROM public.gift_card_wallet_orders) THEN
    RAISE EXCEPTION 'Displayed price proof mutated the wallet or recorded an order';
  END IF;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(v_unlisted::text, v_signature_unlisted);
    RAISE EXCEPTION 'Unreviewed product was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN RESET ROLE; END;

  SET LOCAL ROLE authenticated;
  IF has_function_privilege(current_user, 'public.reserve_gift_card_retail_work()', 'EXECUTE')
    OR has_function_privilege(current_user, 'public.read_gift_card_retail_order_cost(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Customer gained access to worker functions';
  END IF;
  SELECT order_status INTO v_order_status FROM public.confirm_gift_card_wallet_quote(v_payload::text, v_signature);
  IF v_order_status IS DISTINCT FROM 'paid' THEN RAISE EXCEPTION 'Order was not paid'; END IF;
  PERFORM public.confirm_gift_card_wallet_quote(v_payload::text, v_signature);
  RESET ROLE;
  IF (SELECT available_balance FROM public.customer_wallets) <> 2000
     OR (SELECT count(*) FROM public.customer_wallet_transactions) <> 1 THEN
    RAISE EXCEPTION 'Wallet was not debited exactly once';
  END IF;

  DELETE FROM vault.decrypted_secrets WHERE name = 'gift_card_public_checkout_enabled';
  UPDATE public.gift_card_wallet_orders
  SET retail_next_worker_at = statement_timestamp() - interval '1 second'
  WHERE id = v_order;
  SET LOCAL ROLE gift_card_petrock_worker;
  IF (SELECT id FROM public.reserve_gift_card_retail_work() WHERE needs_submission) IS DISTINCT FROM v_order
    OR EXISTS (SELECT FROM public.reserve_gift_card_retail_work())
    OR public.read_gift_card_retail_order_cost(v_order) IS DISTINCT FROM 535
    OR NOT public.claim_gift_card_petrock_attempt(v_order, '2376', 700000)
    OR public.claim_gift_card_petrock_attempt(v_order, '2376', 700000)
    OR public.refund_expired_unattempted_gift_card(v_order)
    OR NOT public.record_gift_card_petrock_submission(v_order, 'mock-petrock-order')
    OR NOT public.capture_gift_card_petrock_result(v_order, 'mock-petrock-order', 'success', 'v1.c3ludGhldGlj.dGFn.Y29kZQ') THEN
    RAISE EXCEPTION 'Retail worker failed to claim and settle the durable order exactly once';
  END IF;
  IF NOT EXISTS (SELECT FROM public.claim_gift_card_voucher_email(v_order))
    OR EXISTS (SELECT FROM public.claim_gift_card_voucher_email(v_order)) THEN
    RAISE EXCEPTION 'Voucher email claim was not once-only';
  END IF;
  RESET ROLE;

  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT FROM public.read_customer_gift_card_voucher(v_order)) THEN
    RAISE EXCEPTION 'Buyer cannot read their settled order voucher';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
  IF EXISTS (SELECT FROM public.read_customer_gift_card_voucher(v_order)) THEN
    RAISE EXCEPTION 'Voucher leaked to a different buyer';
  END IF;
  RESET ROLE;
END;
$$;

ROLLBACK;
