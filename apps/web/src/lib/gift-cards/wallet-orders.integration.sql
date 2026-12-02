-- Run wallet-orders.fixture.sql and the gift-card migrations first, in a disposable database.
BEGIN;

INSERT INTO vault.decrypted_secrets VALUES
  ('gift_card_wallet_quote_hmac', repeat('t', 48)),
  ('gift_card_petrock_pilot_order_id', '50000000-0000-4000-8000-000000000001');
INSERT INTO public.merchants VALUES ('20000000-0000-4000-8000-000000000001', 'ogabassey');
INSERT INTO public.customers VALUES
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');
INSERT INTO public.customer_wallets (id, customer_id, merchant_id, available_balance, total_redeemed)
VALUES ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',20000,0);

DO $$
DECLARE
  payload jsonb;
  proof text;
  confirmation record;
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000);
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (VALUES ('anon'), ('authenticated'), ('service_role'), ('gift_card_petrock_worker')) AS callers(role_name)
    WHERE has_function_privilege(
      callers.role_name,
      'private.is_gift_card_petrock_pilot_order(uuid,uuid,text,bigint)',
      'EXECUTE'
    )
  ) THEN
    RAISE EXCEPTION 'Direct execution of the pilot predicate must be revoked';
  END IF;
  IF has_function_privilege('anon','public.confirm_gift_card_wallet_quote(text,text)','EXECUTE')
     OR has_table_privilege('authenticated','public.gift_card_wallet_orders','SELECT') THEN
    RAISE EXCEPTION 'Unexpected access grants';
  END IF;
  payload := jsonb_build_object(
    'id','50000000-0000-4000-8000-000000000001',
    'userId','10000000-0000-4000-8000-000000000001',
    'merchantId','20000000-0000-4000-8000-000000000001',
    'cardId','2844','totalKobo',1655000,'expiresAt',now_ms + 59000
  );
  proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || payload::text, repeat('t',48),'sha256'),'hex');
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  BEGIN
    PERFORM public.confirm_gift_card_wallet_quote(payload::text,proof);
    RAISE EXCEPTION 'Wrong user was permitted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  BEGIN
    PERFORM public.confirm_gift_card_wallet_quote(jsonb_set(payload,'{totalKobo}','1')::text,proof);
    RAISE EXCEPTION 'Tampered quote was permitted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(payload::text,proof);
    RAISE EXCEPTION 'A signed quote with mismatched Vault economics was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'invalid_gift_card_quote' THEN RAISE; END IF;
  END;
  IF (SELECT available_balance FROM public.customer_wallets) <> 20000
     OR EXISTS (SELECT FROM public.customer_wallet_transactions)
     OR EXISTS (SELECT FROM public.gift_card_wallet_orders) THEN
    RAISE EXCEPTION 'A mismatched binding changed the wallet or ledger';
  END IF;
  BEGIN
    payload := jsonb_set(payload, '{totalKobo}', '1673573');
    proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || payload::text, repeat('t',48),'sha256'),'hex');
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(payload::text,proof);
    RAISE EXCEPTION 'The retired bare-UUID binding was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'invalid_gift_card_quote' THEN RAISE; END IF;
  END;
  IF (SELECT available_balance FROM public.customer_wallets) <> 20000
     OR EXISTS (SELECT FROM public.customer_wallet_transactions)
     OR EXISTS (SELECT FROM public.gift_card_wallet_orders) THEN
    RAISE EXCEPTION 'The retired binding changed the wallet or ledger';
  END IF;
  payload := jsonb_set(payload, '{totalKobo}', '1655000');
  proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || payload::text, repeat('t',48),'sha256'),'hex');
  UPDATE vault.decrypted_secrets
  SET decrypted_secret = '50000000-0000-4000-8000-000000000001:1655000'
  WHERE name = 'gift_card_petrock_pilot_order_id';

  SET LOCAL ROLE authenticated;
  SELECT * INTO confirmation FROM public.confirm_gift_card_wallet_quote(payload::text,proof);
  IF confirmation.order_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'First confirmation did not create a paid order';
  END IF;
  SELECT * INTO confirmation FROM public.confirm_gift_card_wallet_quote(payload::text,proof);
  IF confirmation.order_id IS DISTINCT FROM (payload->>'id')::uuid THEN
    RAISE EXCEPTION 'Replay did not return the same order';
  END IF;
  SET LOCAL ROLE gift_card_petrock_worker;
  IF NOT EXISTS (
    SELECT FROM public.read_gift_card_worker_order(confirmation.order_id)
    WHERE amount_kobo = 1655000 AND product_id = '2844'
  ) THEN
    RAISE EXCEPTION 'Worker cannot read the newly debited pilot order';
  END IF;
  RESET ROLE;

  payload := payload || jsonb_build_object('id','50000000-0000-4000-8000-000000000002','expiresAt',now_ms - 1);
  proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || payload::text, repeat('t',48),'sha256'),'hex');
  BEGIN
    PERFORM public.confirm_gift_card_wallet_quote(payload::text,proof);
    RAISE EXCEPTION 'Expired quote was permitted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  payload := payload || jsonb_build_object('expiresAt',now_ms + 59000);
  proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || payload::text, repeat('t',48),'sha256'),'hex');
  BEGIN
    PERFORM public.confirm_gift_card_wallet_quote(payload::text,proof);
    RAISE EXCEPTION 'Insufficient funds were accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'insufficient_wallet_balance' THEN RAISE; END IF;
  END;

  IF (SELECT available_balance FROM public.customer_wallets) <> 3450.00
     OR (SELECT count(*) FROM public.customer_wallet_transactions) <> 1
     OR (SELECT count(*) FROM public.gift_card_wallet_orders) <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one durable debit and order';
  END IF;

  UPDATE public.customer_wallets SET available_balance = NULL;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(payload::text,proof);
    RAISE EXCEPTION 'Null wallet balance was accepted' USING ERRCODE = 'XX000';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'insufficient_wallet_balance' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.customer_wallet_transactions) <> 1
     OR (SELECT count(*) FROM public.gift_card_wallet_orders) <> 1 THEN
    RAISE EXCEPTION 'Null wallet balance created an order or debit';
  END IF;

  INSERT INTO public.customers VALUES
    ('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
  payload := payload || jsonb_build_object(
    'id','50000000-0000-4000-8000-000000000003',
    'userId','10000000-0000-4000-8000-000000000002'
  );
  proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || payload::text, repeat('t',48),'sha256'),'hex');
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(payload::text,proof);
    RAISE EXCEPTION 'Customer without a wallet was permitted';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'invalid_gift_card_quote' THEN RAISE; END IF;
  END;
  RESET ROLE;
  UPDATE public.customer_wallets SET available_balance = 3450.00;
  payload := payload || jsonb_build_object(
    'id','50000000-0000-4000-8000-000000000004',
    'userId','10000000-0000-4000-8000-000000000001',
    'cardId','3007','totalKobo',200000
  );
  proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || payload::text, repeat('t',48),'sha256'),'hex');
  PERFORM set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO confirmation FROM public.confirm_gift_card_wallet_quote(payload::text,proof);
  RESET ROLE;
  IF confirmation.order_status IS DISTINCT FROM 'paid'
     OR (SELECT available_balance FROM public.customer_wallets) <> 1450.00
     OR (SELECT count(*) FROM public.customer_wallet_transactions) <> 2
     OR (SELECT count(*) FROM public.gift_card_wallet_orders) <> 2 THEN
    RAISE EXCEPTION 'Pilot authorization changed the existing non-pilot quote contract';
  END IF;
  SET LOCAL ROLE gift_card_petrock_worker;
  IF EXISTS (SELECT FROM public.read_gift_card_worker_order(confirmation.order_id)) THEN
    RAISE EXCEPTION 'Pilot worker gained access to another product';
  END IF;
  RESET ROLE;
END;
$$;

ROLLBACK;

BEGIN;
INSERT INTO vault.decrypted_secrets VALUES
  ('gift_card_wallet_quote_hmac', repeat('t', 48)),
  ('gift_card_petrock_pilot_order_id', '50000000-0000-4000-8000-000000000001:705025');
INSERT INTO public.merchants VALUES ('20000000-0000-4000-8000-000000000001', 'ogabassey');
INSERT INTO public.customers VALUES
  ('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');
INSERT INTO public.customer_wallets (id, customer_id, merchant_id, available_balance, total_redeemed)
VALUES ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',8000,0);

DO $$
DECLARE
  v_id uuid := '50000000-0000-4000-8000-000000000001';
  v_user uuid := '10000000-0000-4000-8000-000000000001';
  v_merchant uuid := '20000000-0000-4000-8000-000000000001';
  v_payload text;
  v_proof text;
BEGIN
  v_payload := jsonb_build_object('id',v_id,'userId',v_user,
    'merchantId',v_merchant,'cardId','3633','totalKobo',705025,
    'expiresAt', floor(extract(epoch from clock_timestamp())*1000)+55000)::text;
  v_proof := encode(extensions.hmac('baci:gift-card-wallet:v1' || chr(10) || v_payload, repeat('t',48),'sha256'),'hex');
  PERFORM set_config('request.jwt.claim.sub',v_user::text,true);
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.confirm_gift_card_wallet_quote(v_payload,v_proof);
    RAISE EXCEPTION 'The $4 card was paid without a product-bound approval';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'invalid_gift_card_quote' THEN RAISE; END IF;
  END;
  IF (SELECT available_balance FROM public.customer_wallets) <> 8000
    OR EXISTS (SELECT FROM public.customer_wallet_transactions) THEN
    RAISE EXCEPTION 'Unapproved $4 quote changed the wallet or ledger';
  END IF;

  UPDATE vault.decrypted_secrets
    SET decrypted_secret = v_id::text || ':3633:705025'
    WHERE name = 'gift_card_petrock_pilot_order_id';
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (
    SELECT FROM public.confirm_gift_card_wallet_quote(v_payload,v_proof)
    WHERE order_id = v_id AND order_status = 'paid'
  ) THEN
    RAISE EXCEPTION 'Approved $4 quote did not create a paid order';
  END IF;
  PERFORM public.confirm_gift_card_wallet_quote(v_payload,v_proof);
  RESET ROLE;

  IF (SELECT available_balance FROM public.customer_wallets) <> 949.75
    OR (SELECT count(*) FROM public.customer_wallet_transactions) <> 1 THEN
    RAISE EXCEPTION 'The approved $4 quote did not debit exactly once';
  END IF;
  SET LOCAL ROLE gift_card_petrock_worker;
  IF public.claim_gift_card_petrock_attempt(v_id,'2844',705025) THEN
    RAISE EXCEPTION 'Worker claimed the $4 order against the $10 product';
  END IF;
  IF NOT public.claim_gift_card_petrock_attempt(v_id,'3633',705025) THEN
    RAISE EXCEPTION 'Worker could not claim the matching $4 order';
  END IF;
  IF public.claim_gift_card_petrock_attempt(v_id,'3633',705025) THEN
    RAISE EXCEPTION 'Worker claimed the same $4 order twice';
  END IF;
  RESET ROLE;
END;
$$;
ROLLBACK;
