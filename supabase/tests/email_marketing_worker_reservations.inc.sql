RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"62a00000-0000-4000-8000-000000000032"}', true);

DO $$
DECLARE
  result text;
  reservation uuid;
  campaign uuid := '62a00000-0000-4000-8000-000000000022';
  merchant uuid := '62a00000-0000-4000-8000-000000000002';
BEGIN
  BEGIN
    UPDATE public.email_tenants SET aws_tenant_name = '' WHERE merchant_id = merchant;
    RAISE EXCEPTION 'Merchant could blank the SES tenant name';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    UPDATE public.email_tenants SET aws_configuration_set = 'untracked' WHERE merchant_id = merchant;
    RAISE EXCEPTION 'Merchant could replace the SES feedback configuration';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.email_tenants (merchant_id, aws_tenant_name)
    VALUES (merchant, 'another-merchants-tenant');
    RAISE EXCEPTION 'Merchant could provision a different SES tenant';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF (SELECT outcome FROM public.reserve_email_campaign_test(campaign, merchant, 'global@example.com')) <> 'suppressed'
    OR (SELECT outcome FROM public.reserve_email_campaign_test(campaign, merchant, 'local@example.com')) <> 'suppressed'
  THEN
    RAISE EXCEPTION 'Test sends could bypass global or merchant suppressions';
  END IF;
  SELECT outcome, reservation_id INTO STRICT result, reservation
  FROM public.reserve_email_campaign_test(campaign, merchant, 'test@example.com');
  IF result IS DISTINCT FROM 'reserved' OR reservation IS NULL
    OR NOT public.record_email_campaign_test_message(reservation, 'ses-test-receipt')
    OR (SELECT outcome FROM public.reserve_email_campaign_test(campaign, merchant, 'other@example.com')) <> 'reserved'
    OR (SELECT outcome FROM public.reserve_email_campaign_test(campaign, merchant, 'other@example.com')) <> 'quota_reached'
  THEN
    RAISE EXCEPTION 'Test sends did not consume the monthly allowance';
  END IF;
  BEGIN
    PERFORM public.reserve_email_campaign_test(
      '62a00000-0000-4000-8000-000000000021',
      '62a00000-0000-4000-8000-000000000001', 'test@example.com'
    );
    RAISE EXCEPTION 'An authenticated test send could reserve quota for a different merchant';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

RESET ROLE;
SET LOCAL ROLE email_marketing_worker;
SELECT set_config('request.jwt.claims', '{"role":"email_marketing_worker","merchant_id":"62a00000-0000-4000-8000-000000000002"}', true);
DO $$
DECLARE claim_outcome text;
BEGIN
  IF NOT EXISTS (
    SELECT recipient_email FROM public.email_campaign_test_reservations
    WHERE ses_message_id = 'ses-test-receipt' AND recipient_email = 'test@example.com'
  ) THEN
    RAISE EXCEPTION 'The scoped worker could not look up test feedback';
  END IF;
  SELECT outcome INTO claim_outcome FROM public.email_worker_claim_delivery(
    '62a00000-0000-4000-8000-000000000022',
    '62a00000-0000-4000-8000-000000000002', 'newsletter@example.com'
  );
  IF claim_outcome IS DISTINCT FROM 'quota_reached' THEN
    RAISE EXCEPTION 'Test sends did not consume the campaign worker allowance';
  END IF;
END;
$$;

RESET ROLE;
-- Pin the worker clock in this rolled-back fixture to exercise an active
-- claim across UTC midnight and month-end regardless of the test date.
DO $$
DECLARE
  campaign uuid := '62a00000-0000-4000-8000-000000000022';
  merchant uuid := '62a00000-0000-4000-8000-000000000002';
  token uuid := '62a00000-0000-4000-8000-000000000033';
  definition text;
  limits record;
  start_time timestamptz := '2034-02-01 00:03:00+00';
  result timestamptz;
BEGIN
  SELECT pg_get_functiondef('public.email_worker_start_delivery(uuid,uuid,text,uuid)'::regprocedure)
  INTO definition;
  EXECUTE replace(definition, 'clock_timestamp()', format('%L::timestamptz', start_time));

  INSERT INTO public.email_campaign_deliveries (campaign_id, merchant_id, recipient_email, status, updated_at, claim_token)
  VALUES (campaign, merchant, 'rollover@example.com', 'processing', '2034-01-31 23:59:00+00', token);
  INSERT INTO public.email_campaign_test_reservations (merchant_id, actor_user_id, recipient_email, reserved_at)
  VALUES (merchant, '62a00000-0000-4000-8000-000000000032', 'other-send@example.com', '2034-02-01 00:02:00+00');

  FOR limits IN SELECT * FROM (VALUES (1, 2, false), (2, 1, false), (2, 2, true))
    AS scenarios(daily_limit, monthly_limit, can_start)
  LOOP
    PERFORM set_config('request.jwt.claim.role', 'service_role', true);
    UPDATE public.email_tenants SET daily_warmup_limit = limits.daily_limit, monthly_send_limit = limits.monthly_limit
    WHERE merchant_id = merchant;
    PERFORM set_config('request.jwt.claim.role', '', true);
    SET LOCAL ROLE email_marketing_worker;
    result := public.email_worker_start_delivery(campaign, merchant, 'rollover@example.com', token);
    RESET ROLE;
    IF result IS DISTINCT FROM (CASE WHEN limits.can_start THEN start_time ELSE NULL END) THEN
      RAISE EXCEPTION 'Rollover claim used the wrong quota for daily limit %, monthly limit %',
        limits.daily_limit, limits.monthly_limit;
    END IF;
  END LOOP;
END;
$$;
