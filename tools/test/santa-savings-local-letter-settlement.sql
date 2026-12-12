DO $$
DECLARE
  m uuid := '10000000-0000-4000-8000-000000000001';
  p uuid := '40000000-0000-4000-8000-000000000001';
  a uuid := '20000000-0000-4000-8000-000000000002';
  b uuid := '20000000-0000-4000-8000-000000000003';
  variant uuid := '60000000-0000-4000-8000-000000000001';
  owner_a text := '30000000-0000-4000-8000-000000000002';
  owner_b text := '30000000-0000-4000-8000-000000000003';
  deadline date := ((now() + interval '3 days' - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date;
  cutoff timestamptz;
  comparison_letter text := 'Dear Santa, a < b and 1<2. Thank you <3';
  comparison_deed text := 'I helped when funding was < the amount needed.';
  invalid_tag text;
  first uuid;
  second uuid;
  regular uuid;
  debit uuid := '80000000-0000-4000-8000-000000000003';
  contribution uuid := '90000000-0000-4000-8000-000000000003';
  result jsonb;
BEGIN
  SELECT id INTO STRICT first FROM public.customer_savings_goals
    WHERE merchant_id=m AND customer_id=a AND goal_idempotency_key='test-a';
  SELECT id INTO STRICT regular FROM public.customer_savings_goals
    WHERE merchant_id=m AND customer_id=a AND goal_idempotency_key IS NULL;

  UPDATE public.santa_savings_campaigns SET auto_debit_enabled=true WHERE merchant_id=m;
  SELECT goal_id INTO second FROM public.create_customer_savings_goal(
    b,m,p,variant,'Synthetic iPhone','{}',778750.01,0,62300,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
    'auto_debit','50000000-0000-4000-8000-000000000003',now(),now(),now(),NULL,0,'{"santaSavingsTargetPercent":90}','','test-b','test-b'
  );
  IF NOT EXISTS (SELECT 1 FROM public.customer_savings_goals WHERE id=second
    AND source_mode='auto_debit' AND contribution_frequency='daily' AND preferred_debit_time='08:00'
    AND saved_payment_method_id='50000000-0000-4000-8000-000000000003')
  THEN RAISE EXCEPTION 'Scheduled card consent was not retained'; END IF;
  cutoff := clock_timestamp() + interval '17 minutes';
  UPDATE public.santa_savings_campaigns SET closes_at=cutoff WHERE merchant_id=m;
  SET LOCAL ROLE service_role;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS DISTINCT FROM cutoff
    OR public.get_santa_savings_auto_debit_cutoff(first,m) IS NOT NULL
    OR public.get_santa_savings_auto_debit_cutoff(regular,m) IS NOT NULL
    OR public.get_santa_savings_auto_debit_cutoff(second,'10000000-0000-4000-8000-000000000099') IS NOT NULL
  THEN RAISE EXCEPTION 'The worker must receive the exact live cutoff for only the enrolled auto-debit goal'; END IF;
  RESET ROLE;
  UPDATE public.santa_savings_campaigns SET closes_at=clock_timestamp() WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'A shortened same-day cutoff must stop debit before the original maturity date';
  END IF;
  UPDATE public.santa_savings_campaigns SET opens_at=now()+interval '1 day', closes_at=now()+interval '3 days' WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'An upcoming campaign must reject automatic debits';
  END IF;
  UPDATE public.santa_savings_campaigns SET opens_at=now()-interval '1 day', auto_debit_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Turning off campaign auto-debit must stop existing goals';
  END IF;
  IF (public.get_santa_savings_campaign(m)->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Turning off campaign auto-debit must hide the option';
  END IF;
  UPDATE public.santa_savings_campaigns SET auto_debit_enabled=true WHERE merchant_id=m;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'An unpublished merchant must reject automatic debits';
  END IF;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  UPDATE public.merchant_feature_settings SET customer_device_savings_auto_debit_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Turning off merchant auto-debit must stop existing goals';
  END IF;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open'
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Turning off merchant auto-debit must leave the campaign open for manual savings only';
  END IF;
  UPDATE public.merchant_feature_settings SET customer_device_savings_auto_debit_enabled=true,
    customer_device_savings_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Turning off merchant savings must stop existing Santa debits';
  END IF;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=true WHERE merchant_id=m;
  UPDATE public.customer_savings_goals SET status='paused' WHERE id=second;
  IF public.get_santa_savings_auto_debit_cutoff(second,m) IS NOT NULL THEN
    RAISE EXCEPTION 'Pausing the enrolled goal must stop automatic debits';
  END IF;
  UPDATE public.customer_savings_goals SET status='active' WHERE id=second;
  IF NOT has_function_privilege('service_role', 'public.get_santa_savings_auto_debit_cutoff(uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.get_santa_savings_auto_debit_cutoff(uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.get_santa_savings_auto_debit_cutoff(uuid,uuid)', 'EXECUTE')
    OR has_table_privilege('service_role', 'public.santa_savings_campaigns', 'SELECT')
  THEN RAISE EXCEPTION 'The Santa debit cutoff must be available only via the exact worker RPC'; END IF;
  IF public.get_santa_savings_campaign(m)->'plan'->>'device'
    IS DISTINCT FROM 'iPhone 15 QA · Color: Blue, Storage: 256 GB'
  THEN RAISE EXCEPTION 'The public variant description was not retained'; END IF;
  PERFORM set_config('request.jwt.claim.sub', '30000000-0000-4000-8000-000000000099', true);
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open' OR result->'plan' IS DISTINCT FROM 'null'::jsonb
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'A first-time shopper should see the public campaign without any other shopper plan';
  END IF;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=false WHERE merchant_id=m;
  IF public.get_santa_savings_campaign(m) IS DISTINCT FROM '{"phase":"disabled","plan":null}'::jsonb THEN
    RAISE EXCEPTION 'Turning off merchant savings must hide enrollment from a first-time shopper';
  END IF;
  DELETE FROM public.merchant_feature_settings WHERE merchant_id=m;
  IF public.get_santa_savings_campaign(m) IS DISTINCT FROM '{"phase":"disabled","plan":null}'::jsonb THEN
    RAISE EXCEPTION 'Missing merchant savings settings must hide enrollment from a first-time shopper';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', owner_b, true);
  SET LOCAL ROLE authenticated;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open' OR (result->'plan'->>'goalId')::uuid IS DISTINCT FROM second
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Missing merchant settings must preserve the owned plan while disabling auto-debit';
  END IF;
  RESET ROLE;
  INSERT INTO public.merchant_feature_settings VALUES (m,true,true);
  UPDATE public.customer_savings_goals SET current_amount=700875.00 WHERE id=second;
  result := public.get_santa_savings_campaign(m)->'plan';
  IF (result->>'target')::numeric IS DISTINCT FROM 700875.01
    OR (result->>'canWrite')::boolean IS DISTINCT FROM false
  THEN RAISE EXCEPTION 'Letter should stay locked below the displayed kobo target: %',result; END IF;
  IF jsonb_typeof(result->'devicePrice') IS DISTINCT FROM 'number'
    OR jsonb_typeof(result->'saved') IS DISTINCT FROM 'number'
    OR jsonb_typeof(result->'target') IS DISTINCT FROM 'number'
  THEN RAISE EXCEPTION 'Campaign money fields must be JSON numbers'; END IF;
  UPDATE public.customer_savings_goals SET current_amount=700875.01 WHERE id=second;
  IF (public.get_santa_savings_campaign(m)->'plan'->>'canWrite')::boolean
    IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'Letter should unlock at the displayed kobo target'; END IF;
  -- Simulate the worker's pending contribution and a wallet already credited
  -- by a synthetic provider response. The actual allocation RPC must move the
  -- whole daily contribution into this goal and tolerate webhook replay.
  UPDATE public.customer_savings_goals SET current_amount=677512.51 WHERE id=second;
  INSERT INTO public.customer_wallets (merchant_id,customer_id,available_balance) VALUES (m,b,62300);
  INSERT INTO public.customer_savings_contributions (
    id,goal_id,merchant_id,customer_id,transaction_id,amount,source_type,status,idempotency_key,metadata
  ) VALUES (
    contribution,second,m,b,debit,62300,'paystack_authorization','processing','synthetic-paystack-debit',
    jsonb_build_object('request_fingerprint', jsonb_build_object(
      'goalId',second,'customerId',b,'merchantId',m,'amount',62300,'sourceType','paystack_authorization','sourceId',debit
    ))
  );
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM public.allocate_customer_savings_contribution(second,b,m,62300,'paystack_authorization',debit,'synthetic-paystack-debit');
  PERFORM public.allocate_customer_savings_contribution(second,b,m,62300,'paystack_authorization',debit,'synthetic-paystack-debit');
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  IF (SELECT available_balance FROM public.customer_wallets WHERE merchant_id=m AND customer_id=b) <> 0
    OR (SELECT count(*) FROM public.customer_wallet_transactions WHERE customer_id=b) <> 1
  THEN RAISE EXCEPTION 'Scheduled contribution did not allocate exactly once'; END IF;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My 95% wish');
    RAISE EXCEPTION 'An unpublished storefront must reject new Santa letters';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=false WHERE merchant_id=m;
  SET LOCAL ROLE authenticated;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'open' OR (result->'plan'->>'canWrite')::boolean IS DISTINCT FROM true
    OR (result->>'autoDebitEnabled')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Turning off enrollment must preserve an existing eligible letter';
  END IF;
  result := public.submit_santa_savings_letter(m,'My 95% wish');
  IF result->>'decision' IS DISTINCT FROM 'approved' OR (result->>'verifiedAmount')::numeric IS DISTINCT FROM 739812.51 THEN
    RAISE EXCEPTION '95%% approval failed: %',result;
  END IF;
  result := public.get_santa_savings_campaign(m)->'plan';
  IF result->>'decision' IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Turning off enrollment must preserve the existing verdict';
  END IF;
  IF jsonb_typeof(result->'verifiedAmount') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'The verified amount must be a JSON number';
  END IF;
  RESET ROLE;
  UPDATE public.merchant_feature_settings SET customer_device_savings_enabled=true WHERE merchant_id=m;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  result := public.submit_santa_savings_letter(m,'My 95% wish');
  IF result->>'decision' IS DISTINCT FROM 'approved'
    OR result->>'alreadySubmitted' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Unpublishing must preserve a customer replay of the same Santa letter'; END IF;
  UPDATE public.merchants SET is_published=true WHERE id=m;

  PERFORM set_config('request.jwt.claim.sub', owner_a, true);
  INSERT INTO public.customer_wallets (merchant_id,customer_id,available_balance) VALUES (m,a,623000);
  PERFORM public.allocate_customer_savings_contribution(first,a,m,623000,'wallet',NULL,'synthetic-wallet-debit');
  FOREACH invalid_tag IN ARRAY ARRAY['<é>My wish</é>', '<雪>My wish</雪>'] LOOP
    BEGIN
      PERFORM public.submit_santa_savings_letter(m, invalid_tag, 'I volunteered.');
      RAISE EXCEPTION 'Expected Unicode tags to be rejected';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
    END;
  END LOOP;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'<b>My wish</b>','I volunteered.');
    RAISE EXCEPTION 'Expected direct RPC markup to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish','<strong>I helped</strong>');
    RAISE EXCEPTION 'Expected markup in a direct RPC good deed to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'Dear Santa < svg>','I volunteered.');
    RAISE EXCEPTION 'Expected a spaced tag-like token in a letter to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish',E'<\nstrong>I helped');
    RAISE EXCEPTION 'Expected a multiline tag-like token in a good deed to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,E'\t\n','I volunteered.');
    RAISE EXCEPTION 'Expected a nonblank letter';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_INVALID_LETTER' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish',E'\t\n');
    RAISE EXCEPTION 'Expected a good deed prompt';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_GOOD_DEED_REQUIRED' THEN RAISE; END IF;
  END;
  result := public.submit_santa_savings_letter(m,comparison_letter,comparison_deed);
  IF result->>'decision' IS DISTINCT FROM 'review' OR (result->>'verifiedAmount')::numeric IS DISTINCT FROM 623000 THEN
    RAISE EXCEPTION '80%% review failed: %',result;
  END IF;
  UPDATE public.customer_savings_goals SET current_amount=778750 WHERE id=first;
  result := public.submit_santa_savings_letter(m,comparison_letter,comparison_deed);
  IF result->>'decision' IS DISTINCT FROM 'review'
    OR result->>'alreadySubmitted' IS DISTINCT FROM 'true'
    OR NOT EXISTS (SELECT 1 FROM public.santa_savings_entries
      WHERE goal_id=first AND letter=comparison_letter AND good_deed=comparison_deed) THEN
    RAISE EXCEPTION 'Replay must return the original verdict without changing the letter: %', result;
  END IF;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'Different letter');
    RAISE EXCEPTION 'Expected a changed letter to be rejected after a decision';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_LETTER_ALREADY_SUBMITTED' THEN RAISE; END IF;
  END;
  UPDATE public.customer_savings_goals SET status='cancelled' WHERE id=first;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,variant,'Synthetic iPhone','{}',778750.01,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual',NULL,now(),now(),NULL,NULL,0,
      '{"santaSavingsTargetPercent":80}','','test-cancelled-reentry','test-cancelled-reentry'
    );
    RAISE EXCEPTION 'A cancelled plan must retain its only Santa campaign entry';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_PLAN_EXISTS' THEN RAISE; END IF;
  END;
  result := public.get_santa_savings_campaign(m)->'plan';
  IF (result->>'goalId')::uuid IS DISTINCT FROM first
    OR result->>'decision' IS DISTINCT FROM 'review'
    OR result->>'goalStatus' IS DISTINCT FROM 'cancelled'
  THEN RAISE EXCEPTION 'Cancelling a goal must preserve the verdict and show the cancelled status'; END IF;
  UPDATE public.customer_savings_goals SET status='spent' WHERE id=first;
  IF public.get_santa_savings_campaign(m)->'plan'->>'goalStatus' IS DISTINCT FROM 'spent'
  THEN RAISE EXCEPTION 'Spent goals must remain visible as spent in the campaign response'; END IF;
  IF (SELECT count(*) FROM public.santa_savings_entries WHERE decision IS NOT NULL AND chatwoot_conversation_id IS NULL) <> 2 THEN
    RAISE EXCEPTION 'Expected both staff follow-ups queued';
  END IF;
  UPDATE public.santa_savings_campaigns SET opens_at=now()-interval '2 days',closes_at=now()-interval '1 day' WHERE merchant_id=m;
  IF public.get_santa_savings_campaign(m)->>'phase' <> 'closed' THEN
    RAISE EXCEPTION 'Expected closed campaign';
  END IF;
  PERFORM pg_temp.assert_santa_schedule_locked(second, 'closed');
  UPDATE public.customer_savings_goals SET target_amount=800000 WHERE id=first;
  IF (SELECT target_amount FROM public.customer_savings_goals WHERE id=first) IS DISTINCT FROM 800000 THEN
    RAISE EXCEPTION 'An expired campaign must allow ordinary device changes';
  END IF;
  -- Test the defensive guard in the disposable fixture even without the schema constraint.
  ALTER TABLE public.santa_savings_campaigns ALTER COLUMN closes_at DROP NOT NULL;
  UPDATE public.santa_savings_campaigns SET closes_at=NULL WHERE merchant_id=m;
  BEGIN
    UPDATE public.customer_savings_goals SET target_amount=800001 WHERE id=first;
    RAISE EXCEPTION 'A missing campaign close must block device changes';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'santa_savings_device_not_swappable' THEN RAISE; END IF;
  END;
  UPDATE public.santa_savings_campaigns SET closes_at=now()-interval '1 day' WHERE merchant_id=m;
  ALTER TABLE public.santa_savings_campaigns ALTER COLUMN closes_at SET NOT NULL;
END;
$$;
