-- DB Replay exercises the installed goal, letter and debit RPCs with isolated rows.
-- No provider calls are made and every fixture change rolls back.
BEGIN;

CREATE FUNCTION pg_temp.santa_id(p_suffix integer) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$
  SELECT ('7caa0000-0000-4000-8000-' || lpad(p_suffix::text, 12, '0'))::uuid
$$;

CREATE FUNCTION pg_temp.santa_assert(p_ok boolean, p_message text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', p_message; END IF;
END;
$$;

CREATE FUNCTION pg_temp.santa_create_goal(
  p_customer uuid, p_start date, p_deadline date, p_key text
) RETURNS uuid LANGUAGE sql AS $$
  SELECT goal_id FROM public.create_customer_savings_goal(
    p_customer, pg_temp.santa_id(10), pg_temp.santa_id(11), NULL,
    'Santa replay device', '{}'::jsonb, 100.01, 0, 10, 'daily', '08:00',
    p_start, p_deadline, 'manual', NULL, now(), now(), NULL, NULL, 0,
    '{"santaSavingsTargetPercent":80}'::jsonb, '', p_key, p_key
  ) WHERE success
$$;

-- Replay revokes default PUBLIC execute. Grant access only to the fixture roles that call these helpers.
GRANT EXECUTE ON FUNCTION pg_temp.santa_id(integer),
  pg_temp.santa_create_goal(uuid, date, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.santa_assert(boolean, text) TO authenticated, service_role;

INSERT INTO auth.users(id) VALUES
  (pg_temp.santa_id(1)), (pg_temp.santa_id(2)), (pg_temp.santa_id(3));
-- The merchant and feature-setting audit triggers require an actor during seeding.
SELECT pg_catalog.set_config('app.audit_actor_user_id', pg_temp.santa_id(1)::text, true);
INSERT INTO public.merchants(id, email, business_name, slug, is_published)
VALUES (pg_temp.santa_id(10), 'santa-replay-merchant@example.test',
  'Santa Replay Merchant', 'santa-replay-contract', true);
INSERT INTO public.customers(id, merchant_id, user_id, email, first_name) VALUES
  (pg_temp.santa_id(21), pg_temp.santa_id(10), pg_temp.santa_id(1), 'santa-replay-one@example.test', 'Reviewer'),
  (pg_temp.santa_id(22), pg_temp.santa_id(10), pg_temp.santa_id(2), 'santa-replay-two@example.test', 'Approver');
INSERT INTO public.products(id, merchant_id, name, price, status, stock_quantity)
VALUES (pg_temp.santa_id(11), pg_temp.santa_id(10), 'Santa replay device', 100.01, 'active', 3),
  (pg_temp.santa_id(12), pg_temp.santa_id(10), 'Replacement replay device', 100.01, 'active', 3);
INSERT INTO public.merchant_feature_settings(merchant_id,
  customer_device_savings_enabled, customer_device_savings_auto_debit_enabled)
VALUES (pg_temp.santa_id(10), true, true)
ON CONFLICT (merchant_id) DO UPDATE SET
  customer_device_savings_enabled = EXCLUDED.customer_device_savings_enabled,
  customer_device_savings_auto_debit_enabled = EXCLUDED.customer_device_savings_auto_debit_enabled;
INSERT INTO public.santa_savings_campaigns(merchant_id) VALUES (pg_temp.santa_id(10));
SELECT pg_catalog.set_config('app.audit_actor_user_id', '', true);

DO $$
DECLARE
  merchant uuid := pg_temp.santa_id(10);
  reviewer uuid := pg_temp.santa_id(21);
  approver uuid := pg_temp.santa_id(22);
  starts_on date := (clock_timestamp() AT TIME ZONE 'Africa/Lagos')::date + 1;
  deadline date := starts_on + 1;
  opens_at_test timestamptz := (starts_on + time '12:00') AT TIME ZONE 'Africa/Lagos';
  closes_at_test timestamptz := (deadline + 1)::timestamp AT TIME ZONE 'Africa/Lagos';
  review_goal uuid;
  approve_goal uuid;
  campaign jsonb;
  verdict jsonb;
BEGIN
  PERFORM pg_temp.santa_assert(EXISTS (
    SELECT 1 FROM public.santa_savings_campaigns WHERE merchant_id = merchant
    AND opens_at = '2026-12-06 23:00+00'::timestamptz
    AND closes_at = '2026-12-25 23:00+00'::timestamptz
  ), 'Campaign defaults must match the Lagos schedule');
  PERFORM pg_temp.santa_assert(
    NOT has_any_column_privilege('authenticated', 'public.santa_savings_entries', 'SELECT, UPDATE')
    AND NOT has_any_column_privilege('anon', 'public.santa_savings_entries', 'SELECT, UPDATE'),
    'Customers must not be able to bypass letter ownership and verification');

  UPDATE public.santa_savings_campaigns
  SET opens_at = opens_at_test, closes_at = closes_at_test
  WHERE merchant_id = merchant;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', pg_temp.santa_id(3)::text, true);
  campaign := public.get_santa_savings_campaign(merchant);
  PERFORM pg_temp.santa_assert(campaign->>'phase' = 'upcoming'
    AND campaign->'plan' = 'null'::jsonb
    AND (campaign->>'opensOn')::date = starts_on
    AND (campaign->>'opensAt')::timestamptz = opens_at_test
    AND (campaign->>'deadline')::date = deadline
    AND campaign->'autoDebitEnabled' = 'false'::jsonb,
    'First-time shoppers must see the exact upcoming Lagos schedule and the default debit setting');

  PERFORM set_config('request.jwt.claim.sub', pg_temp.santa_id(1)::text, true);
  BEGIN
    PERFORM pg_temp.santa_create_goal(reviewer, starts_on, deadline, 'before-open');
    RAISE EXCEPTION 'Campaign must reject a plan before opening';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  RESET ROLE;
  opens_at_test := clock_timestamp() - interval '1 day';
  UPDATE public.santa_savings_campaigns SET opens_at = opens_at_test
    WHERE merchant_id = merchant;

  SET LOCAL ROLE authenticated;
  review_goal := pg_temp.santa_create_goal(reviewer, starts_on, deadline, 'review-plan');
  PERFORM pg_temp.santa_assert(review_goal IS NOT NULL AND
    pg_temp.santa_create_goal(reviewer, starts_on, deadline, 'review-plan') = review_goal,
    'The same create request must return its existing Santa plan');
  BEGIN
    PERFORM pg_temp.santa_create_goal(reviewer, starts_on, deadline, 'duplicate-plan');
    RAISE EXCEPTION 'A second request must not create another Santa plan';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_PLAN_EXISTS' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub', pg_temp.santa_id(2)::text, true);
  approve_goal := pg_temp.santa_create_goal(approver, starts_on, deadline, 'approve-plan');
  PERFORM pg_temp.santa_assert(approve_goal IS NOT NULL AND approve_goal <> review_goal,
    'Two customers must have independent Santa plans');
  PERFORM set_config('request.jwt.claim.sub', pg_temp.santa_id(3)::text, true);
  campaign := public.get_santa_savings_campaign(merchant);
  PERFORM pg_temp.santa_assert(campaign->>'phase' = 'open' AND campaign->'plan' = 'null'::jsonb
    AND (campaign->>'opensAt')::timestamptz = opens_at_test,
    'An open campaign retains the opening time without exposing another customer''s plan');
  BEGIN
    PERFORM public.submit_santa_savings_letter(merchant, 'A wish from another shopper');
    RAISE EXCEPTION 'Another shopper must not be able to send a letter for an owned plan';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_GOAL_REQUIRED' THEN RAISE; END IF;
  END;

  RESET ROLE;
  BEGIN
    UPDATE public.customer_savings_goals SET contribution_frequency = 'weekly' WHERE id = review_goal;
    RAISE EXCEPTION 'An enrolled Santa schedule must remain daily';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_SCHEDULE_LOCKED' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.customer_savings_goals SET product_id = pg_temp.santa_id(12) WHERE id = review_goal;
    RAISE EXCEPTION 'An enrolled device must remain fixed while the campaign is open';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'santa_savings_device_not_swappable' THEN RAISE; END IF;
  END;
  -- Synthetic balances let us exercise the exact kobo thresholds without payment.
  UPDATE public.customer_savings_goals SET current_amount = 80.00 WHERE id = review_goal;
  UPDATE public.customer_savings_goals SET current_amount = 95.01 WHERE id = approve_goal;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', pg_temp.santa_id(1)::text, true);
  BEGIN
    PERFORM public.submit_santa_savings_letter(merchant, 'My wish', 'I helped a neighbour.');
    RAISE EXCEPTION '80.00 must fall short of the 80.01 threshold';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_TARGET_NOT_REACHED' THEN RAISE; END IF;
  END;
  RESET ROLE;
  UPDATE public.customer_savings_goals SET current_amount = 80.01 WHERE id = review_goal;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.submit_santa_savings_letter(merchant, 'My wish');
    RAISE EXCEPTION 'A below-95%% submission must require a good deed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_GOOD_DEED_REQUIRED' THEN RAISE; END IF;
  END;
  verdict := public.submit_santa_savings_letter(merchant, 'My wish', 'I helped a neighbour.');
  PERFORM pg_temp.santa_assert(verdict = '{"decision":"review","verifiedAmount":80.01}'::jsonb,
    'Reaching the selected target must record the verified balance for review');
  verdict := public.submit_santa_savings_letter(merchant, 'My wish', 'I helped a neighbour.');
  PERFORM pg_temp.santa_assert(verdict->'alreadySubmitted' = 'true'::jsonb,
    'Replaying the same letter must return the existing verdict');

  RESET ROLE;
  UPDATE public.santa_savings_campaigns SET closes_at = clock_timestamp() WHERE merchant_id = merchant;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', pg_temp.santa_id(2)::text, true);
  BEGIN
    PERFORM public.submit_santa_savings_letter(merchant, 'My funded wish');
    RAISE EXCEPTION 'Even a funded plan must not accept a letter at or after the cutoff';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  RESET ROLE;
  UPDATE public.santa_savings_campaigns SET closes_at = closes_at_test WHERE merchant_id = merchant;
  SET LOCAL ROLE authenticated;
  verdict := public.submit_santa_savings_letter(merchant, 'My funded wish');
  PERFORM pg_temp.santa_assert(verdict = '{"decision":"approved","verifiedAmount":95.01}'::jsonb,
    'Funding at least 95 percent must approve without a good-deed response');
  campaign := public.get_santa_savings_campaign(merchant);
  PERFORM pg_temp.santa_assert(campaign->'plan'->>'goalId' = approve_goal::text
    AND campaign->'plan'->'devicePrice' = '100.01'::jsonb
    AND campaign->'plan'->'target' = '80.01'::jsonb
    AND campaign->'plan'->'saved' = '95.01'::jsonb
    AND campaign->'plan'->'verifiedAmount' = '95.01'::jsonb,
    'The signed-in customer must receive only their own numeric savings snapshot');
  RESET ROLE;
END;
$$;

DO $$
DECLARE
  merchant uuid := pg_temp.santa_id(10);
  shopper uuid := pg_temp.santa_id(23);
  card uuid := pg_temp.santa_id(31);
  scheduled_at timestamptz := clock_timestamp();
  lagos_day date := (scheduled_at AT TIME ZONE 'Africa/Lagos')::date;
  deadline date;
  debit_goal uuid;
  payment_key text;
  provider_reference text;
  prepared jsonb;
  payment_id uuid;
  contribution_id uuid;
  acknowledgment jsonb;
  worker_receipt uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.customers(id, merchant_id, user_id, email, first_name)
  VALUES (shopper, merchant, pg_temp.santa_id(3), 'santa-replay-debit@example.test', 'Debit fixture');
  INSERT INTO public.customer_saved_payment_methods(id, merchant_id, customer_id, provider,
    provider_customer_email, authorization_code, authorization_signature, reusable, is_active)
  VALUES (card, merchant, shopper, 'paystack', 'santa-replay-debit@example.test',
    'AUTH_SYNTHETIC_SANTA_REPLAY', 'synthetic-santa-replay-signature', true, true);
  UPDATE public.santa_savings_campaigns SET auto_debit_enabled = true
  WHERE merchant_id = merchant
  RETURNING ((closes_at - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date INTO deadline;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', pg_temp.santa_id(3)::text, true);
  SELECT goal_id INTO STRICT debit_goal FROM public.create_customer_savings_goal(
    shopper, merchant, pg_temp.santa_id(11), NULL, 'Santa debit fixture', '{}'::jsonb,
    100.01, 0, 10, 'daily', '08:00', lagos_day, deadline, 'auto_debit', card,
    now(), now(), now(), NULL, 0, '{"santaSavingsTargetPercent":80}'::jsonb,
    '', 'debit-plan', 'debit-plan'
  ) WHERE success;
  RESET ROLE;

  payment_key := 'savings:' || debit_goal::text || ':' || lagos_day::text;
  provider_reference := 'SVG-' || left(replace(debit_goal::text, '-', ''), 12) || '-' || lagos_day::text;
  SET LOCAL ROLE service_role;
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  prepared := public.prepare_santa_savings_auto_debit(
    merchant, debit_goal, shopper, 10, payment_key, provider_reference, scheduled_at
  );
  payment_id := (prepared->>'transactionId')::uuid;
  contribution_id := (prepared->>'contributionId')::uuid;
  PERFORM pg_temp.santa_assert(payment_id IS NOT NULL AND contribution_id IS NOT NULL,
    'The worker must prepare one transaction and contribution');
  PERFORM pg_temp.santa_assert(public.transition_santa_savings_auto_debit(
    merchant, debit_goal, payment_key, provider_reference, 'recover', NULL, NULL, NULL, NULL
  )->>'outcome' = 'unchanged', 'The worker must leave a live preparation lease intact');

  UPDATE public.transactions SET metadata = metadata || jsonb_build_object(
    'santa_prepare_until', clock_timestamp() - interval '1 second') WHERE id = payment_id;
  PERFORM pg_temp.santa_assert(public.transition_santa_savings_auto_debit(
    merchant, debit_goal, payment_key, provider_reference, 'recover', NULL, NULL, NULL, NULL
  )->>'outcome' = 'cancelled', 'The worker must recover an expired unsent preparation');
  PERFORM pg_temp.santa_assert(EXISTS (
    SELECT 1 FROM public.transactions WHERE id = payment_id AND status = 'cancelled'
      AND gateway_reference <> provider_reference AND gateway_response IS NULL
      AND NOT (metadata ? 'santa_dispatch_authorized_at')
      AND metadata->>'undispatched_gateway_reference' = provider_reference
  ) AND EXISTS (
    SELECT 1 FROM public.customer_savings_contributions WHERE id = contribution_id
      AND status = 'cancelled' AND idempotency_key <> payment_key
      AND wallet_transaction_id IS NULL AND processed_at IS NULL
      AND metadata->>'undispatched_idempotency_key' = payment_key
  ), 'Recovery must release both keys without provider dispatch or wallet settlement');
  PERFORM pg_temp.santa_assert(public.authorize_santa_savings_auto_debit(
    merchant, debit_goal, payment_key, provider_reference, payment_id, contribution_id, card, gen_random_uuid()
  )->>'outcome' = 'unchanged', 'A delayed authorization must leave the retired pair untouched');

  prepared := public.prepare_santa_savings_auto_debit(
    merchant, debit_goal, shopper, 10, payment_key, provider_reference, scheduled_at
  );
  payment_id := (prepared->>'transactionId')::uuid;
  contribution_id := (prepared->>'contributionId')::uuid;
  acknowledgment := public.authorize_santa_savings_auto_debit(
    merchant, debit_goal, payment_key, provider_reference, payment_id, contribution_id, card, worker_receipt
  );
  PERFORM pg_temp.santa_assert(acknowledgment->>'outcome' = 'dispatch_authorized'
    AND (acknowledgment->>'dispatchReceipt')::uuid = worker_receipt,
    'The database must bind the receipt the worker already holds');
  PERFORM pg_temp.santa_assert(public.transition_santa_savings_auto_debit(
    merchant, debit_goal, payment_key, provider_reference, 'cancel_authorized', payment_id, contribution_id, NULL, worker_receipt
  )->>'outcome' = 'cancelled', 'The worker receipt must retire a committed authorization whose acknowledgment was lost');
  PERFORM pg_temp.santa_assert(EXISTS (
    SELECT 1 FROM public.transactions WHERE id = payment_id AND status = 'cancelled'
      AND gateway_reference = provider_reference AND gateway_response IS NULL
  ) AND EXISTS (
    SELECT 1 FROM public.customer_savings_contributions WHERE id = contribution_id
      AND status = 'cancelled' AND idempotency_key = payment_key AND wallet_transaction_id IS NULL
  ), 'Retiring an acknowledged or unacknowledged authorization must keep its canonical keys');
  RESET ROLE;
END;
$$;

ROLLBACK;
