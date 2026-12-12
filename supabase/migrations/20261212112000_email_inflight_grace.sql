CREATE OR REPLACE FUNCTION public.email_worker_batch(p_campaign uuid,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 m uuid:=public.email_worker_merchant();
 c public.email_campaigns%ROWTYPE;
 t public.email_tenants%ROWTYPE;
 j public.email_campaign_jobs%ROWTYPE;
 n integer; d integer; mo integer; cap integer; batch jsonb;
 ts timestamptz:=clock_timestamp(); ts_lease timestamptz; audience jsonb; unresolved integer;
BEGIN
 IF m IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid email batch'; END IF;
 SELECT * INTO STRICT t FROM public.email_tenants WHERE merchant_id=m FOR UPDATE;
 SELECT * INTO STRICT c FROM public.email_campaigns WHERE merchant_id=m AND id=p_campaign
 AND status IN ('sending','scheduled') AND (status='sending' OR scheduled_at IS NULL OR scheduled_at<=ts) FOR UPDATE;
 ts:=clock_timestamp();
 IF t.reputation_status='paused' THEN RAISE EXCEPTION 'Sending paused'; END IF;
 -- An explicitly configured ceiling permits automatic warm-up. Never raise a manual cap by default.
 IF t.reputation_status='healthy' AND t.monthly_send_limit>t.daily_warmup_limit AND t.warmup_ceiling>t.daily_warmup_limit
 AND coalesce(t.warmup_advanced_at,t.created_at)<ts-interval '24 hours' AND EXISTS (
   SELECT 1 FROM public.email_campaign_deliveries x WHERE x.merchant_id=m
     AND x.sent_at>=ts-interval '48 hours' AND x.sent_at<ts-interval '24 hours'
   HAVING count(*) FILTER (WHERE x.status='delivered')>=ceil(t.daily_warmup_limit*0.8)
     AND count(*) FILTER (WHERE x.status='complained')=0
     AND count(*) FILTER (WHERE x.status='bounced')*100<count(*)*2
 ) THEN
   UPDATE public.email_tenants SET daily_warmup_limit=least(warmup_ceiling,monthly_send_limit,ceil(daily_warmup_limit*1.25)::int),
     warmup_advanced_at=ts WHERE merchant_id=m RETURNING * INTO t;
 END IF;
 SELECT * INTO j FROM public.email_campaign_jobs WHERE campaign_id=c.id;
 IF NOT FOUND THEN
   SELECT coalesce(jsonb_agg(candidate),'[]'::jsonb) INTO audience FROM (
   SELECT DISTINCT a.email,a.display_name FROM (
     SELECT lower(btrim(s.email)) email,NULL::text display_name FROM public.newsletter_subscribers s
     WHERE s.merchant_id=m AND s.status='subscribed' AND (c.segment='all_active' OR (
       c.segment IN ('santa_wishers','santa_granted_unpurchased','santa_denied_bnpl') AND EXISTS (
         SELECT 1 FROM public.santa_interactions i WHERE i.merchant_id=m AND lower(btrim(i.customer_email))=lower(btrim(s.email))
         AND (c.segment='santa_wishers' OR (c.segment='santa_denied_bnpl' AND i.interaction_type='wish_denied')
           OR (c.segment='santa_granted_unpurchased' AND i.interaction_type='wish_granted' AND i.order_id IS NULL))
       ) AND (c.segment<>'santa_granted_unpurchased' OR NOT EXISTS (
         SELECT 1 FROM public.orders o WHERE o.merchant_id=m AND o.payment_status='paid' AND lower(btrim(o.customer_email))=lower(btrim(s.email))
       ))
     ))
     UNION ALL
     (SELECT DISTINCT ON (lower(btrim(o.customer_email))) lower(btrim(o.customer_email)),o.customer_name
     FROM public.orders o WHERE c.segment='recent_buyers_2026' AND o.merchant_id=m AND o.payment_status='paid'
     AND o.created_at>='2026-01-01 00:00:00+00' ORDER BY lower(btrim(o.customer_email)),o.created_at DESC,o.customer_name)
   ) a WHERE a.email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
   AND NOT EXISTS (SELECT 1 FROM public.email_suppressions s WHERE (s.merchant_id=m OR s.merchant_id IS NULL) AND lower(btrim(s.email))=a.email)
   AND NOT EXISTS (SELECT 1 FROM public.newsletter_subscribers s WHERE s.merchant_id=m AND lower(btrim(s.email))=a.email AND s.status='unsubscribed')
   LIMIT t.plan_contact_limit::bigint+1
   ) candidate;
   IF jsonb_array_length(audience)>t.plan_contact_limit THEN RAISE EXCEPTION 'Campaign exceeds contact entitlement'; END IF;
   -- Preserve historical outcomes, but retire unsent legacy work outside the frozen audience.
   UPDATE public.email_campaign_deliveries x SET status='suppressed',claim_token=NULL
   WHERE x.campaign_id=c.id AND x.status IN ('pending','failed','processing')
   AND (x.status<>'processing' OR (x.send_started_at IS NULL AND x.ses_message_id IS NULL))
   AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset(audience) a(email text) WHERE a.email=x.recipient_email);
   INSERT INTO public.email_campaign_deliveries AS dest(merchant_id,campaign_id,recipient_email,recipient_name)
   SELECT m,c.id,a.email,a.display_name FROM jsonb_to_recordset(audience) a(email text,display_name text)
   ON CONFLICT(campaign_id,recipient_email) DO UPDATE SET recipient_name=excluded.recipient_name
   WHERE dest.status IN ('pending','failed','processing') AND (dest.status<>'processing' OR (dest.send_started_at IS NULL AND dest.ses_message_id IS NULL));
   SELECT count(*) INTO n FROM public.email_campaign_deliveries WHERE campaign_id=c.id;
   IF n>t.plan_contact_limit THEN RAISE EXCEPTION 'Campaign exceeds contact entitlement'; END IF;
   INSERT INTO public.email_campaign_jobs(campaign_id,total) VALUES(c.id,n) RETURNING * INTO j;
 END IF;
 IF j.total>t.plan_contact_limit THEN RAISE EXCEPTION 'Campaign exceeds current contact entitlement'; END IF;
 SELECT count(*),count(*) FILTER (WHERE status='processing' AND (send_started_at IS NOT NULL OR ses_message_id IS NOT NULL))
 INTO n,unresolved FROM public.email_campaign_deliveries WHERE campaign_id=c.id AND status IN ('pending','failed','processing');
 IF unresolved>0 AND unresolved=n THEN
   -- An overlapping webhook or timer can see the last send before SES returns.
   -- Never retry an ambiguous attempt. Wait for its lease before pausing.
   IF EXISTS (SELECT 1 FROM public.email_campaign_deliveries x WHERE x.campaign_id=c.id
     AND x.status='processing' AND greatest(x.send_started_at,x.updated_at)>=ts-interval '15 minutes') THEN
     RETURN jsonb_build_object('deferred',true,'total',j.total,'remaining',n,'recipients','[]'::jsonb);
   END IF;
   RAISE EXCEPTION 'Sending paused pending provider reconciliation';
 END IF;
 IF j.next_run_at>ts AND n>0 THEN
   RETURN jsonb_build_object('deferred',true,'total',j.total,'remaining',n,'recipients','[]'::jsonb);
 END IF;
 SELECT day_used,month_used INTO d,mo FROM public.email_campaign_quota_usage(m,ts);
 cap:=least(p_limit,t.daily_warmup_limit-d,t.monthly_send_limit-mo);

 IF cap<=0 AND n>0 THEN
   SELECT min(updated_at)+interval '15 minutes 1 second' INTO ts_lease
   FROM public.email_campaign_deliveries WHERE merchant_id=m AND status='processing'
   AND send_started_at IS NULL AND updated_at>=ts-interval '15 minutes';
   UPDATE public.email_campaign_jobs SET next_run_at=least(ts_lease,CASE WHEN mo>=t.monthly_send_limit
     THEN (date_trunc('month',ts AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC'
     ELSE (date_trunc('day',ts AT TIME ZONE 'UTC')+interval '1 day') AT TIME ZONE 'UTC' END) WHERE campaign_id=c.id;
   RETURN jsonb_build_object('deferred',true,'total',j.total,'remaining',n,'recipients','[]'::jsonb);
 END IF;
 SELECT coalesce(jsonb_agg(x),'[]'::jsonb) INTO batch FROM (
   SELECT recipient_email email,recipient_name name FROM public.email_campaign_deliveries
   WHERE campaign_id=c.id AND (status='pending' OR (status='failed' AND updated_at<ts-interval '5 minutes')
   OR (status='processing' AND send_started_at IS NULL AND ses_message_id IS NULL AND updated_at<ts-interval '15 minutes'))
   ORDER BY updated_at,recipient_email LIMIT greatest(cap,0)
 ) x;
 RETURN jsonb_build_object('deferred',false,'total',j.total,'remaining',n,'recipients',batch);
END;
$$;
REVOKE ALL ON FUNCTION public.email_worker_batch(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.email_worker_batch(uuid,integer) TO email_marketing_worker;
