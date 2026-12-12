BEGIN;

DO $$
DECLARE internal_table text;
BEGIN
  FOREACH internal_table IN ARRAY ARRAY['email_provider_budget', 'email_campaign_jobs'] LOOP
    ASSERT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = internal_table AND permissive = 'RESTRICTIVE'
      AND cmd = 'ALL' AND roles = ARRAY['public']::name[]
      AND qual = 'false' AND with_check = 'false'
    ), 'Expected explicit deny-all policy on ' || internal_table;
  END LOOP;
END;
$$;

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
UPDATE public.email_campaigns SET segment='all_active' WHERE id='62a00000-0000-4000-8000-000000000021';
SELECT set_config('request.jwt.claims','{"role":"email_marketing_worker","merchant_id":"62a00000-0000-4000-8000-000000000001"}',true);
DO $$
DECLARE m uuid:=public.email_worker_merchant(); c uuid:=gen_random_uuid(); b jsonb; token uuid:=gen_random_uuid();
BEGIN

 c:='62a00000-0000-4000-8000-000000000021';
 INSERT INTO public.newsletter_subscribers(merchant_id,email,status,source) VALUES(m,'a@example.com','subscribed','import'),(m,'b@example.com','subscribed','import');
 INSERT INTO public.newsletter_subscribers(merchant_id,email,status,source) VALUES(m,'blocked@example.com','subscribed','import');
 INSERT INTO public.email_suppressions(merchant_id,email,reason) VALUES(m,' Blocked@example.com ','manual');
 b:=public.email_worker_batch(c,1);
 ASSERT (b->>'total')::int=2 AND jsonb_array_length(b->'recipients')=1;
 INSERT INTO public.newsletter_subscribers(merchant_id,email,status,source) VALUES(m,'c@example.com','subscribed','import');
 ASSERT (public.email_worker_batch(c,2)->>'total')::int=2;
 UPDATE public.email_campaign_deliveries SET status='processing',claim_token=token WHERE campaign_id=c AND recipient_email='a@example.com';
 UPDATE public.newsletter_subscribers SET status='unsubscribed' WHERE merchant_id=m AND email='a@example.com';
 ASSERT public.email_worker_start_delivery(c,m,'a@example.com',token) IS NULL;
 ASSERT (SELECT available_at<=clock_timestamp() FROM public.email_provider_budget);
 ASSERT (SELECT status='suppressed' FROM public.email_campaign_deliveries WHERE campaign_id=c AND recipient_email='a@example.com');
 BEGIN
   PERFORM public.email_worker_batch('62a00000-0000-4000-8000-000000000022',1);
   RAISE EXCEPTION 'cross-merchant batch permitted';
 EXCEPTION WHEN no_data_found THEN NULL;
 END;
 UPDATE public.email_provider_budget SET available_at=clock_timestamp()+interval '800 milliseconds';
 UPDATE public.email_campaign_deliveries SET status='processing',claim_token=token WHERE campaign_id=c AND recipient_email='b@example.com';
 BEGIN
   PERFORM public.email_worker_start_delivery(c,m,'b@example.com',token);
   RAISE EXCEPTION 'Expected short pacing rollback';
 EXCEPTION WHEN SQLSTATE 'PES01' THEN NULL;
 END;
 UPDATE public.email_provider_budget SET available_at=now()+interval '1 minute';
 UPDATE public.email_campaign_deliveries SET status='processing',claim_token=token WHERE campaign_id=c AND recipient_email='b@example.com';
 ASSERT public.email_worker_start_delivery(c,m,'b@example.com',token) IS NULL;
 b:=public.email_worker_batch(c,2);
 ASSERT (b->>'deferred')::boolean AND (b->>'remaining')::int=1;
 UPDATE public.email_campaign_jobs SET next_run_at=now()+interval '1 day' WHERE campaign_id=c;
 UPDATE public.email_campaign_deliveries SET status='processing',updated_at=now()-interval '10 minutes' WHERE campaign_id=c AND recipient_email='b@example.com';
 -- Provider backoff is independent of the tenant claim lease.
 UPDATE public.email_campaign_jobs SET next_run_at=now()+interval '1 month' WHERE campaign_id=c;
 ASSERT (SELECT next_run_at>now()+interval '20 days' FROM public.email_campaign_jobs WHERE campaign_id=c);
 UPDATE public.email_campaign_jobs SET next_run_at=now() WHERE campaign_id=c;
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 UPDATE public.email_tenants SET monthly_send_limit=1 WHERE merchant_id=m;
 PERFORM set_config('request.jwt.claim.role','',true);
 b:=public.email_worker_batch(c,2);
 ASSERT (b->>'deferred')::boolean;
 ASSERT (SELECT next_run_at BETWEEN now()+interval '5 minutes' AND now()+interval '6 minutes' FROM public.email_campaign_jobs WHERE campaign_id=c);
 UPDATE public.email_campaign_deliveries SET send_started_at=clock_timestamp() WHERE campaign_id=c AND recipient_email='b@example.com';
 b:=public.email_worker_batch(c,2);
 ASSERT (b->>'deferred')::boolean AND jsonb_array_length(b->'recipients')=0;
 UPDATE public.email_campaign_deliveries SET send_started_at=now()-interval '16 minutes',updated_at=now()-interval '16 minutes' WHERE campaign_id=c AND recipient_email='b@example.com';
 BEGIN
   PERFORM public.email_worker_batch(c,2);
   RAISE EXCEPTION 'Expected stale attempt pause';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'Sending paused pending provider reconciliation' THEN RAISE; END IF;
 END;
END $$;
ROLLBACK;
