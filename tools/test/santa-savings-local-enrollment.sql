INSERT INTO public.merchants VALUES ('10000000-0000-4000-8000-000000000001','ogabassey','Ogabassey QA');
INSERT INTO public.customers VALUES
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001'),
 ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002'),
 ('20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003');
INSERT INTO public.products VALUES ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','iPhone 15 QA','active',778750);
INSERT INTO public.merchant_feature_settings VALUES ('10000000-0000-4000-8000-000000000001',true,true);
INSERT INTO public.customer_saved_payment_methods VALUES ('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','paystack',true,true);
INSERT INTO public.customer_saved_payment_methods VALUES ('50000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','paystack',true,true);
INSERT INTO public.santa_savings_campaigns (merchant_id) VALUES ('10000000-0000-4000-8000-000000000001');
BEGIN;
CREATE FUNCTION pg_temp.assert_santa_schedule_locked(goal_id uuid, phase text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  change text;
BEGIN
  FOREACH change IN ARRAY ARRAY[
    'start_date = start_date + 1',
    'maturity_date = maturity_date + 1',
    'contribution_frequency = ''weekly''',
    'metadata = jsonb_set(metadata, ''{santaSavingsTargetPercent}'', ''100'')',
    'metadata = metadata - ''santaSavingsTargetPercent'''
  ] LOOP
    BEGIN
      EXECUTE format('UPDATE public.customer_savings_goals SET %s WHERE id = $1', change) USING goal_id;
      RAISE EXCEPTION 'Expected the Santa schedule guard to block % while %', change, phase;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'SANTA_SCHEDULE_LOCKED' THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;
DO $$
DECLARE
  m uuid := '10000000-0000-4000-8000-000000000001';
  p uuid := '40000000-0000-4000-8000-000000000001';
  a uuid := '20000000-0000-4000-8000-000000000002';
  b uuid := '20000000-0000-4000-8000-000000000003';
  variant uuid := '60000000-0000-4000-8000-000000000001';
  hidden_variant uuid := '60000000-0000-4000-8000-000000000002';
  owner_a text := '30000000-0000-4000-8000-000000000002';
  owner_b text := '30000000-0000-4000-8000-000000000003';
  opens_on date := (now() AT TIME ZONE 'Africa/Lagos')::date + 2;
  opening_at timestamptz := (opens_on + time '12:00') AT TIME ZONE 'Africa/Lagos';
  deadline date := ((now() + interval '3 days' - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date;
  cutoff timestamptz;
  first uuid;
  regular uuid;
  result jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', owner_a, true);
  IF NOT EXISTS (SELECT 1 FROM public.santa_savings_campaigns
     WHERE merchant_id=m AND opens_at='2026-12-06 23:00+00' AND closes_at='2026-12-25 23:00+00')
  THEN RAISE EXCEPTION 'Incorrect Lagos dates'; END IF;
  result := public.get_santa_savings_campaign(m);
  IF (result->>'opensAt')::timestamptz IS DISTINCT FROM timestamptz '2026-12-06 23:00+00'
    OR (result->>'opensOn')::date IS DISTINCT FROM date '2026-12-07'
  THEN RAISE EXCEPTION 'Expected the standard midnight Lagos opening'; END IF;
  IF (result->>'closesAt')::timestamptz IS DISTINCT FROM timestamptz '2026-12-25 23:00+00'
    OR (result->>'deadline')::date IS DISTINCT FROM date '2026-12-25'
  THEN RAISE EXCEPTION 'Expected the standard midnight cutoff and inclusive Lagos date'; END IF;
  IF has_table_privilege('authenticated', 'public.santa_savings_entries', 'SELECT')
    OR has_table_privilege('authenticated', 'public.santa_savings_entries', 'UPDATE')
  THEN RAISE EXCEPTION 'Customer can bypass the campaign RPCs'; END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='public'
    AND tablename IN ('santa_savings_campaigns','santa_savings_entries')
    AND permissive='RESTRICTIVE' AND cmd='ALL'
    AND roles @> ARRAY['anon'::name,'authenticated'::name] AND qual='false' AND with_check='false') <> 2
  THEN RAISE EXCEPTION 'Both Santa tables need an explicit restrictive customer policy'; END IF;
  DELETE FROM public.santa_savings_campaigns WHERE merchant_id=m;
  BEGIN
    INSERT INTO public.customer_savings_goals
      (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode,metadata)
    VALUES(m,a,p,778750,'daily',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual','{"santaSavingsTargetPercent":80}');
    RAISE EXCEPTION 'Expected enrollment to be unavailable without a campaign';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_SAVINGS_UNAVAILABLE' THEN RAISE; END IF;
  END;
  INSERT INTO public.santa_savings_campaigns(merchant_id) VALUES(m);
  cutoff := ((opens_on + 1) + time '12:00') AT TIME ZONE 'Africa/Lagos';
  UPDATE public.santa_savings_campaigns SET opens_at=opening_at,
    closes_at=cutoff WHERE merchant_id=m;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' <> 'upcoming' THEN
    RAISE EXCEPTION 'Expected upcoming campaign';
  END IF;
  IF (result->>'opensAt')::timestamptz IS DISTINCT FROM opening_at
    OR (result->>'opensOn')::date IS DISTINCT FROM opens_on THEN
    RAISE EXCEPTION 'Expected the exact noon opening and its Lagos date';
  END IF;
  IF (result->>'closesAt')::timestamptz IS DISTINCT FROM cutoff
    OR (result->>'deadline')::date IS DISTINCT FROM (opens_on + 1)
  THEN RAISE EXCEPTION 'Expected the shortened noon cutoff and its Lagos date'; END IF;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  IF public.get_santa_savings_campaign(m) IS DISTINCT FROM '{"phase":"disabled","plan":null}'::jsonb THEN
    RAISE EXCEPTION 'Campaign discovery revealed an unpublished storefront';
  END IF;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  BEGIN
    INSERT INTO public.customer_savings_goals
      (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode,metadata)
    VALUES(m,a,p,778750,'daily',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual','{"santaSavingsTargetPercent":80}');
    RAISE EXCEPTION 'Expected enrollment to be closed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  cutoff := clock_timestamp();
  IF cutoff <= now() THEN RAISE EXCEPTION 'Expected wall clock to advance past transaction start'; END IF;
  opening_at := now() - interval '1 day';
  UPDATE public.santa_savings_campaigns SET opens_at=opening_at, closes_at=cutoff WHERE merchant_id=m;
  result := public.get_santa_savings_campaign(m);
  IF result->>'phase' IS DISTINCT FROM 'closed' THEN
    RAISE EXCEPTION 'Campaign phase used the transaction start after the campaign closed';
  END IF;
  IF (result->>'opensAt')::timestamptz IS DISTINCT FROM opening_at THEN
    RAISE EXCEPTION 'A closed campaign must retain its exact opening time';
  END IF;
  BEGIN
    INSERT INTO public.customer_savings_goals
      (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode,metadata)
    VALUES(m,a,p,778750,'daily',(now() AT TIME ZONE 'Africa/Lagos')::date,
      ((cutoff - interval '1 second') AT TIME ZONE 'Africa/Lagos')::date,'manual','{"santaSavingsTargetPercent":80}');
    RAISE EXCEPTION 'Enrollment used the transaction start after the campaign closed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_CAMPAIGN_CLOSED' THEN RAISE; END IF;
  END;
  UPDATE public.santa_savings_campaigns SET closes_at=now()+interval '3 days' WHERE merchant_id=m;
  UPDATE public.merchants SET is_published=false WHERE id=m;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual',NULL,now(),now(),NULL,NULL,0,
      '{"santaSavingsTargetPercent":80}','','test-unpublished','test-unpublished'
    );
    RAISE EXCEPTION 'An unpublished storefront must reject Santa enrollment';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_SAVINGS_UNAVAILABLE' THEN RAISE; END IF;
  END;
  UPDATE public.merchants SET is_published=true WHERE id=m;
  INSERT INTO public.product_variants (id,merchant_id,product_id,is_inventory_anchor,price_override)
    VALUES (hidden_variant,m,p,true,90000);
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,hidden_variant,'Synthetic iPhone','{}',90000,0,10000,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
      'manual',NULL,now(),now(),NULL,NULL,0,'{"santaSavingsTargetPercent":80}','','test-hidden-variant','test-hidden-variant'
    );
    RAISE EXCEPTION 'Expected a hidden variant to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_PRICE_CHANGED' THEN RAISE; END IF;
  END;
  SELECT goal_id INTO first FROM public.create_customer_savings_goal(
    a,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
    'manual',NULL,now(),now(),NULL,NULL,0,'{"santaSavingsTargetPercent":80}','','test-a','test-a'
  );
  IF first IS NULL THEN RAISE EXCEPTION 'No existing goal RPC result'; END IF;
  PERFORM pg_temp.assert_santa_schedule_locked(first, 'open');
  UPDATE public.customer_savings_goals SET metadata=metadata || '{"testNote":"ordinary update"}' WHERE id=first;
  IF (SELECT metadata FROM public.customer_savings_goals WHERE id=first)
    IS DISTINCT FROM '{"santaSavingsTargetPercent":80,"testNote":"ordinary update"}'::jsonb
  THEN RAISE EXCEPTION 'Unrelated metadata on a Santa goal must remain editable'; END IF;
  INSERT INTO public.customer_savings_goals
    (merchant_id,customer_id,product_id,target_amount,contribution_frequency,start_date,maturity_date,source_mode)
  VALUES(m,a,p,778750,'daily',deadline-1,deadline,'manual') RETURNING id INTO regular;
  UPDATE public.customer_savings_goals SET maturity_date=deadline+1,contribution_frequency='weekly'
    WHERE id=regular;
  IF NOT EXISTS (SELECT 1 FROM public.customer_savings_goals WHERE id=regular
    AND maturity_date=deadline+1 AND contribution_frequency='weekly')
  THEN RAISE EXCEPTION 'Regular goals must retain their ordinary schedule updates'; END IF;
  BEGIN
    UPDATE public.customer_savings_goals SET target_amount=800000 WHERE id=first;
    RAISE EXCEPTION 'Expected the Santa device to be locked during the campaign';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'santa_savings_device_not_swappable' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      a,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',(now() AT TIME ZONE 'Africa/Lagos')::date,deadline,
      'manual',NULL,now(),now(),NULL,NULL,0,'{"santaSavingsTargetPercent":80}','','test-duplicate-a','test-duplicate-a'
    );
    RAISE EXCEPTION 'Expected the second Santa goal to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_PLAN_EXISTS' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish','I volunteered.');
    RAISE EXCEPTION 'Expected an unsaved plan to be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_TARGET_NOT_REACHED' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub', owner_b, true);
  IF public.get_santa_savings_campaign(m)->>'plan' IS NOT NULL THEN RAISE EXCEPTION 'Cross-customer disclosure'; END IF;
  BEGIN
    PERFORM public.submit_santa_savings_letter(m,'My wish','I volunteered.');
    RAISE EXCEPTION 'Expected no cross-customer submission';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_GOAL_REQUIRED' THEN RAISE; END IF;
  END;

  INSERT INTO public.product_variants (id,merchant_id,product_id,attributes,price_override)
    VALUES (variant,m,p,'{"storage":"256 GB","color":"Blue"}',778750.01);
  BEGIN
    PERFORM public.create_customer_savings_goal(
      b,m,p,NULL,'Synthetic iPhone','{}',778750,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'manual',NULL,now(),now(),NULL,NULL,0,
      '{"santaSavingsTargetPercent":90}','','test-missing-variant','test-missing-variant'
    );
    RAISE EXCEPTION 'Expected the public variant to be required';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_VARIANT_REQUIRED' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.create_customer_savings_goal(
      b,m,p,variant,'Synthetic iPhone','{}',778750.01,0,62300,'daily','08:00',
      (now() AT TIME ZONE 'Africa/Lagos')::date,deadline,'auto_debit',
      '50000000-0000-4000-8000-000000000003',now(),now(),now(),NULL,0,
      '{"santaSavingsTargetPercent":90}','','test-b','test-b'
    );
    RAISE EXCEPTION 'Expected unenabled Santa auto debit to be blocked';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SANTA_SAVINGS_UNAVAILABLE' THEN RAISE; END IF;
  END;
END;
$$;
