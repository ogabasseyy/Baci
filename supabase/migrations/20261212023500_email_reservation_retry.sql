-- Shorten a period deferral when a live claim might expire sooner.
CREATE FUNCTION public.email_job_lease_retry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE expires_at timestamptz;
BEGIN
 SELECT min(d.updated_at)+interval '15 minutes 1 second' INTO expires_at
 FROM public.email_campaign_deliveries d
 JOIN public.email_campaigns c ON c.merchant_id=d.merchant_id
 WHERE c.id=NEW.campaign_id AND d.status='processing' AND d.send_started_at IS NULL
 AND d.updated_at>=clock_timestamp()-interval '15 minutes';
 NEW.next_run_at:=least(NEW.next_run_at,expires_at);
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.email_job_lease_retry() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER email_job_retry BEFORE UPDATE OF next_run_at ON public.email_campaign_jobs
 FOR EACH ROW EXECUTE FUNCTION public.email_job_lease_retry();

-- Charge the pacing slot only after the consent trigger permits the send.
CREATE OR REPLACE FUNCTION public.email_worker_start_delivery(
  p_campaign_id uuid, p_merchant_id uuid, p_recipient_email text, p_claim_token uuid
)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  started_at timestamptz;
  tenant public.email_tenants%ROWTYPE;
  delivery_id uuid;
  claimed_at timestamptz;
  used_day integer;
  used_month integer;
  moves_month boolean;
  budget public.email_provider_budget%ROWTYPE;
  retry_at timestamptz;
BEGIN
  IF p_merchant_id IS NULL OR p_merchant_id IS DISTINCT FROM public.email_worker_merchant()
    OR p_claim_token IS NULL THEN
    RAISE EXCEPTION 'Email worker claim is outside its merchant scope' USING ERRCODE = '42501';
  END IF;
  -- Claims and test-send reservations take this same tenant lock before
  -- counting usage, so none can exclude an attempt that starts here.
  SELECT * INTO tenant
  FROM public.email_tenants t WHERE t.merchant_id = p_merchant_id FOR UPDATE;
  IF NOT FOUND OR tenant.reputation_status = 'paused' THEN RETURN NULL; END IF;

  started_at := clock_timestamp();
  SELECT d.id, d.updated_at INTO delivery_id, claimed_at
  FROM public.email_campaign_deliveries d
  WHERE d.merchant_id = p_merchant_id AND d.campaign_id = p_campaign_id
    AND d.recipient_email = lower(btrim(p_recipient_email))
    AND d.status = 'processing' AND d.claim_token = p_claim_token
    AND d.send_started_at IS NULL AND d.updated_at >= started_at - interval '15 minutes'
  FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF (claimed_at AT TIME ZONE 'UTC')::date <> (started_at AT TIME ZONE 'UTC')::date THEN
    moves_month := date_trunc('month', claimed_at AT TIME ZONE 'UTC')
      <> date_trunc('month', started_at AT TIME ZONE 'UTC');
    SELECT q.day_used, q.month_used INTO used_day, used_month
    FROM public.email_campaign_quota_usage(p_merchant_id, started_at) q;
    IF used_day >= tenant.daily_warmup_limit
      OR used_month + (CASE WHEN moves_month THEN 1 ELSE 0 END) > tenant.monthly_send_limit
    THEN
      RETURN NULL;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.email_campaign_jobs WHERE campaign_id=p_campaign_id) THEN
    SELECT * INTO STRICT budget FROM public.email_provider_budget WHERE singleton FOR UPDATE;
    IF (SELECT count(*) FROM public.email_campaign_deliveries WHERE send_started_at>=started_at-interval '24 hours')
      + (SELECT count(*) FROM public.email_campaign_test_reservations WHERE reserved_at>=started_at-interval '24 hours')>=budget.rolling_day THEN
      retry_at:=started_at+interval '5 minutes';
    ELSIF budget.available_at>started_at THEN
      retry_at:=budget.available_at;
    END IF;
    IF retry_at IS NOT NULL THEN
      UPDATE public.email_campaign_jobs SET next_run_at=greatest(next_run_at,retry_at) WHERE campaign_id=p_campaign_id;
      UPDATE public.email_campaign_deliveries SET status='pending',claim_token=NULL WHERE id=delivery_id;
      RETURN NULL;
    END IF;

  END IF;
  UPDATE public.email_campaign_deliveries SET send_started_at = started_at
  WHERE id = delivery_id RETURNING send_started_at INTO started_at;
  IF started_at IS NOT NULL AND budget.per_second IS NOT NULL THEN
    UPDATE public.email_provider_budget SET available_at=clock_timestamp()+interval '1 second'/budget.per_second WHERE singleton;
  END IF;
  RETURN started_at;
END;
$$;

REVOKE ALL ON FUNCTION public.email_worker_start_delivery(uuid, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_worker_start_delivery(uuid, uuid, text, uuid)
  TO email_marketing_worker;
