BEGIN;

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES (
  '62a00000-0000-4000-8000-000000000032', '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'email-worker-owner@example.com', 'test',
  now(), now(), now(), '{}', '{}'
);

SELECT set_config('app.audit_actor_user_id', '62a00000-0000-4000-8000-000000000032', true);
INSERT INTO public.merchants (id, user_id, email, business_name, slug) VALUES
  ('62a00000-0000-4000-8000-000000000001', NULL, 'one@example.com', 'Email worker one', 'email-worker-scope-1'),
  ('62a00000-0000-4000-8000-000000000002', '62a00000-0000-4000-8000-000000000032',
    'two@example.com', 'Email worker two', 'email-worker-scope-2');
SELECT set_config('app.audit_actor_user_id', '', true);

INSERT INTO public.email_tenants (id, merchant_id, aws_tenant_name) VALUES
  ('62a00000-0000-4000-8000-000000000011', '62a00000-0000-4000-8000-000000000001', 'email-worker-scope-1'),
  ('62a00000-0000-4000-8000-000000000012', '62a00000-0000-4000-8000-000000000002', 'email-worker-scope-2');

SELECT set_config('request.jwt.claim.role', 'service_role', true);
UPDATE public.email_tenants SET daily_warmup_limit = 2
WHERE id = '62a00000-0000-4000-8000-000000000011';
UPDATE public.email_tenants SET monthly_send_limit = 2
WHERE id = '62a00000-0000-4000-8000-000000000012';
SELECT set_config('request.jwt.claim.role', '', true);

INSERT INTO public.email_campaigns (id, merchant_id, tenant_id, name, subject, html_body, text_body, status) VALUES
  ('62a00000-0000-4000-8000-000000000021', '62a00000-0000-4000-8000-000000000001', '62a00000-0000-4000-8000-000000000011', 'One', 'Subject', 'Email', 'Email', 'scheduled'),
  ('62a00000-0000-4000-8000-000000000022', '62a00000-0000-4000-8000-000000000002', '62a00000-0000-4000-8000-000000000012', 'Two', 'Subject', 'Email', 'Email', 'scheduled');

INSERT INTO public.email_suppressions (email, reason) VALUES ('global@example.com', 'manual');

INSERT INTO public.email_suppressions (merchant_id, email, reason) VALUES
  ('62a00000-0000-4000-8000-000000000002', 'local@example.com', 'manual');

SET LOCAL ROLE email_marketing_worker;
SELECT set_config('request.jwt.claims', '{"role":"email_marketing_worker","merchant_id":"62a00000-0000-4000-8000-000000000001"}', true);

DO $$
DECLARE
  count_visible integer;
  delivery_id uuid;
  claim_result boolean;
  delivery_recorded boolean;
  claim_outcome text;
  old_token uuid;
  new_token uuid;
  campaign uuid := '62a00000-0000-4000-8000-000000000021';
  merchant uuid := '62a00000-0000-4000-8000-000000000001';
BEGIN
  SELECT count(id) INTO count_visible FROM public.email_campaigns
    WHERE id IN ('62a00000-0000-4000-8000-000000000021', '62a00000-0000-4000-8000-000000000022');
  IF count_visible <> 1 THEN
    RAISE EXCEPTION 'Worker can see the wrong campaigns';
  END IF;

  IF has_column_privilege(current_user, 'public.orders', 'total', 'SELECT')
    OR has_column_privilege(current_user, 'public.email_tenants', 'daily_warmup_limit', 'UPDATE')
    OR has_column_privilege(current_user, 'public.email_campaign_deliveries', 'send_started_at', 'INSERT')
    OR has_function_privilege(current_user, 'public.record_email_campaign_delivery_event(text,uuid,uuid,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.email_worker_global_suppressions(text[])', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'Worker or public role has excess privileges';
  END IF;

  BEGIN
    INSERT INTO public.newsletter_subscribers (merchant_id, email, source, status)
    VALUES ('62a00000-0000-4000-8000-000000000002', 'foreign@example.com', 'import', 'subscribed');
    RAISE EXCEPTION 'Worker could import a subscriber into another merchant audience';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    INSERT INTO public.newsletter_subscribers (merchant_id, email, source, status)
    VALUES (merchant, 'wrong-source@example.com', 'santa', 'subscribed');
    RAISE EXCEPTION 'Worker could set a different subscriber source';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  INSERT INTO public.newsletter_subscribers (merchant_id, email, source, status)
  VALUES (merchant, 'imported@example.com', 'import', 'subscribed');
  BEGIN
    UPDATE public.newsletter_subscribers SET status = 'subscribed'
    WHERE merchant_id = merchant AND email = 'imported@example.com';
    RAISE EXCEPTION 'Worker could change subscriber status without opting out';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  UPDATE public.newsletter_subscribers SET status = 'unsubscribed'
  WHERE merchant_id = merchant AND email = 'imported@example.com';
  IF NOT EXISTS (
    SELECT email FROM public.newsletter_subscribers
    WHERE merchant_id = merchant AND email = 'imported@example.com' AND status = 'unsubscribed'
  ) THEN
    RAISE EXCEPTION 'Scoped worker could not read or opt out a subscriber';
  END IF;

  -- These worker reads must not require the ungranted columns referenced by
  -- legacy application policies; the database checks them even on empty tables.
  PERFORM id FROM public.santa_interactions WHERE merchant_id = merchant;
  PERFORM id FROM public.domains WHERE merchant_id = merchant;
  PERFORM domain FROM public.merchant_email_domains WHERE merchant_id = merchant;
  PERFORM id FROM public.orders WHERE merchant_id = merchant;

  INSERT INTO public.email_suppressions (merchant_id, email, reason) VALUES (
    '62a00000-0000-4000-8000-000000000001', 'Mixed@Example.com', 'manual'
  );
  IF NOT EXISTS (SELECT email FROM public.email_suppressions WHERE email = 'mixed@example.com') THEN
    RAISE EXCEPTION 'Mixed-case suppression was not normalized';
  END IF;

  IF EXISTS (SELECT email FROM public.email_suppressions WHERE email = 'global@example.com')
    OR NOT EXISTS (SELECT email FROM public.email_worker_global_suppressions(ARRAY['global@example.com']))
  THEN
    RAISE EXCEPTION 'Worker should only find unrelated global suppressions by exact address';
  END IF;

  BEGIN
    PERFORM public.email_worker_claim_delivery(
      '62a00000-0000-4000-8000-000000000022',
      '62a00000-0000-4000-8000-000000000001', 'buyer@example.com'
    );
    RAISE EXCEPTION 'Claim accepted a different merchant campaign';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  SELECT claimed INTO claim_result FROM public.email_worker_claim_delivery(
    '62a00000-0000-4000-8000-000000000021',
    '62a00000-0000-4000-8000-000000000001', 'buyer@example.com'
  );
  IF NOT COALESCE(claim_result, false) THEN
    RAISE EXCEPTION 'Scoped campaign delivery was not claimed';
  END IF;
  SELECT id INTO STRICT delivery_id FROM public.email_campaign_deliveries
    WHERE campaign_id = '62a00000-0000-4000-8000-000000000021' AND recipient_email = 'buyer@example.com';

  UPDATE public.email_campaign_deliveries SET status = 'sent', sent_at = now() WHERE id = delivery_id;
  UPDATE public.email_campaigns SET status = 'sending', sent_count = 1
    WHERE id = '62a00000-0000-4000-8000-000000000021';

  SELECT transitioned INTO delivery_recorded FROM public.email_worker_record_delivery_event('delivery', delivery_id);
  IF NOT COALESCE(delivery_recorded, false) OR NOT EXISTS (
    SELECT id FROM public.email_campaigns
    WHERE id = '62a00000-0000-4000-8000-000000000021' AND delivered_count = 1
  ) THEN
    RAISE EXCEPTION 'Scoped event did not persist delivery and campaign counter';
  END IF;

  -- Simulate a worker persisting a summary it calculated before another
  -- worker had committed a newer count and started a new delivery.
  SELECT claim_token INTO STRICT old_token FROM public.email_worker_claim_delivery(
    campaign, merchant, 'buyer-two@example.com'
  );
  UPDATE public.email_campaigns SET sent_count = 0, status = 'sent', completed_at = now()
    WHERE id = '62a00000-0000-4000-8000-000000000021';
  IF NOT EXISTS (
    SELECT id FROM public.email_campaigns
    WHERE id = '62a00000-0000-4000-8000-000000000021'
      AND status = 'sending' AND sent_count = 1 AND completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'A stale summary lowered the count or completed an in-flight campaign';
  END IF;

  UPDATE public.email_campaign_deliveries SET updated_at = now() - interval '20 minutes'
  WHERE campaign_id = campaign AND recipient_email = 'buyer-two@example.com';
  IF public.email_worker_start_delivery(campaign, merchant, 'buyer-two@example.com', old_token) IS NOT NULL THEN
    RAISE EXCEPTION 'An expired lease could start a delivery';
  END IF;

  SELECT claim_token INTO STRICT new_token FROM public.email_worker_claim_delivery(
    campaign, merchant, 'buyer-two@example.com'
  );
  IF new_token IS NULL OR new_token = old_token THEN
    RAISE EXCEPTION 'Reclaiming an expired lease did not issue a new token';
  END IF;
  IF public.email_worker_start_delivery(campaign, merchant, 'buyer-two@example.com', old_token) IS NOT NULL THEN
    RAISE EXCEPTION 'A replaced claim could start a delivery';
  END IF;
  IF public.email_worker_start_delivery(campaign, merchant, 'buyer-two@example.com', new_token) IS NULL THEN
    RAISE EXCEPTION 'A current claim could not start a delivery';
  END IF;

  UPDATE public.email_campaign_deliveries
  SET send_started_at = now() - interval '20 minutes', updated_at = now() - interval '20 minutes'
  WHERE campaign_id = '62a00000-0000-4000-8000-000000000021'
    AND recipient_email = 'buyer-two@example.com';
  SELECT claimed INTO claim_result FROM public.email_worker_claim_delivery(
    '62a00000-0000-4000-8000-000000000021',
    '62a00000-0000-4000-8000-000000000001', 'buyer-two@example.com'
  );
  IF COALESCE(claim_result, true) THEN
    RAISE EXCEPTION 'An uncertain SES attempt was reclaimed after the lease expired';
  END IF;

  SELECT outcome INTO claim_outcome FROM public.email_worker_claim_delivery(
    '62a00000-0000-4000-8000-000000000021',
    '62a00000-0000-4000-8000-000000000001', 'buyer-three@example.com'
  );
  IF claim_outcome IS DISTINCT FROM 'quota_reached' THEN
    RAISE EXCEPTION 'An uncertain attempt stopped counting toward quota';
  END IF;

  UPDATE public.email_campaign_deliveries
  SET status = 'failed', send_started_at = NULL
  WHERE campaign_id = '62a00000-0000-4000-8000-000000000021'
    AND recipient_email = 'buyer-two@example.com' AND status = 'processing';
  UPDATE public.email_campaigns SET sent_count = 1, status = 'sent', completed_at = now()
    WHERE id = campaign;
  IF NOT EXISTS (
    SELECT id FROM public.email_campaigns
    WHERE id = campaign AND status = 'sending' AND completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'A stale summary completed a campaign with a retryable failure';
  END IF;
  SELECT claimed INTO claim_result FROM public.email_worker_claim_delivery(
    '62a00000-0000-4000-8000-000000000021',
    '62a00000-0000-4000-8000-000000000001', 'buyer-two@example.com'
  );
  IF NOT COALESCE(claim_result, false) THEN
    RAISE EXCEPTION 'The worker could not retry a delivery explicitly rejected by SES';
  END IF;

  IF current_user <> 'email_marketing_worker'
    OR nullif(current_setting('request.jwt.claim.role', true), '') IS NOT NULL
    OR (current_setting('request.jwt.claims', true)::jsonb->>'role') <> 'email_marketing_worker'
  THEN
    RAISE EXCEPTION 'Wrapper role leaked into its caller';
  END IF;
END;
$$;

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

ROLLBACK;
