-- Atomic increment helper for email campaign counters so concurrent or retried webhooks stay idempotent-safe.

CREATE OR REPLACE FUNCTION public.increment_email_campaign_counter(
  p_campaign_id uuid,
  p_counter text
)
RETURNS TABLE (
  tenant_id uuid,
  sent_count integer,
  delivered_count integer,
  bounce_count integer,
  permanent_bounce_count integer,
  complaint_count integer,
  unsubscribe_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_counter NOT IN (
    'delivered_count',
    'bounce_count',
    'permanent_bounce_count',
    'complaint_count',
    'unsubscribe_count'
  ) THEN
    RAISE EXCEPTION 'Invalid email campaign counter: %', p_counter;
  END IF;

  RETURN QUERY
  UPDATE public.email_campaigns AS ec
  SET
    delivered_count = CASE
      WHEN p_counter = 'delivered_count' THEN ec.delivered_count + 1
      ELSE ec.delivered_count
    END,
    bounce_count = CASE
      WHEN p_counter IN ('bounce_count', 'permanent_bounce_count') THEN ec.bounce_count + 1
      ELSE ec.bounce_count
    END,
    permanent_bounce_count = CASE
      WHEN p_counter = 'permanent_bounce_count' THEN ec.permanent_bounce_count + 1
      ELSE ec.permanent_bounce_count
    END,
    complaint_count = CASE
      WHEN p_counter = 'complaint_count' THEN ec.complaint_count + 1
      ELSE ec.complaint_count
    END,
    unsubscribe_count = CASE
      WHEN p_counter = 'unsubscribe_count' THEN ec.unsubscribe_count + 1
      ELSE ec.unsubscribe_count
    END,
    updated_at = now()
  WHERE ec.id = p_campaign_id
  RETURNING
    ec.tenant_id,
    ec.sent_count,
    ec.delivered_count,
    ec.bounce_count,
    ec.permanent_bounce_count,
    ec.complaint_count,
    ec.unsubscribe_count;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_email_campaign_counter(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_email_campaign_counter(uuid, text) TO service_role;

-- Atomically transition a delivery row, increment its campaign counter, and
-- auto-pause the tenant on reputation thresholds within a single transaction.
CREATE OR REPLACE FUNCTION public.record_email_campaign_delivery_event(
  p_event_type text,
  p_delivery_id uuid DEFAULT NULL,
  p_campaign_id uuid DEFAULT NULL,
  p_recipient_email text DEFAULT NULL
)
RETURNS TABLE (
  transitioned boolean,
  tenant_id uuid,
  sent_count integer,
  delivered_count integer,
  bounce_count integer,
  permanent_bounce_count integer,
  complaint_count integer,
  unsubscribe_count integer,
  tenant_paused boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_campaign_id uuid;
  v_counter text;
  v_tenant_id uuid;
  v_sent_count integer;
  v_delivered_count integer;
  v_bounce_count integer;
  v_permanent_bounce_count integer;
  v_complaint_count integer;
  v_unsubscribe_count integer;
  v_tenant_paused boolean := false;
BEGIN
  IF p_event_type IN ('bounce', 'permanent_bounce') THEN
    UPDATE public.email_campaign_deliveries
    SET status = 'bounced', updated_at = now()
    WHERE id = p_delivery_id
      AND status IS DISTINCT FROM 'bounced'
    RETURNING campaign_id INTO v_campaign_id;

    v_counter := CASE
      WHEN p_event_type = 'permanent_bounce' THEN 'permanent_bounce_count'
      ELSE 'bounce_count'
    END;
  ELSIF p_event_type = 'complaint' THEN
    UPDATE public.email_campaign_deliveries
    SET status = 'complained', updated_at = now()
    WHERE id = p_delivery_id
      AND status IS DISTINCT FROM 'complained'
    RETURNING campaign_id INTO v_campaign_id;

    v_counter := 'complaint_count';
  ELSIF p_event_type = 'delivery' THEN
    UPDATE public.email_campaign_deliveries
    SET
      delivered_at = now(),
      status = CASE WHEN status = 'sent' THEN 'delivered' ELSE status END,
      updated_at = now()
    WHERE id = p_delivery_id
      AND delivered_at IS NULL
    RETURNING campaign_id INTO v_campaign_id;

    v_counter := 'delivered_count';
  ELSIF p_event_type = 'unsubscribe' THEN
    UPDATE public.email_campaign_deliveries
    SET status = 'suppressed', updated_at = now()
    WHERE campaign_id = p_campaign_id
      AND lower(recipient_email) = lower(btrim(COALESCE(p_recipient_email, '')))
      AND status IN ('sent', 'delivered')
    RETURNING campaign_id INTO v_campaign_id;

    v_counter := 'unsubscribe_count';
  ELSE
    RAISE EXCEPTION 'Invalid email campaign delivery event type: %', p_event_type;
  END IF;

  IF v_campaign_id IS NULL THEN
    RETURN QUERY SELECT
      false,
      NULL::uuid,
      0,
      0,
      0,
      0,
      0,
      0,
      false;
    RETURN;
  END IF;

  SELECT
    c.tenant_id,
    c.sent_count,
    c.delivered_count,
    c.bounce_count,
    c.permanent_bounce_count,
    c.complaint_count,
    c.unsubscribe_count
  INTO
    v_tenant_id,
    v_sent_count,
    v_delivered_count,
    v_bounce_count,
    v_permanent_bounce_count,
    v_complaint_count,
    v_unsubscribe_count
  FROM public.increment_email_campaign_counter(v_campaign_id, v_counter) AS c;

  IF v_tenant_id IS NULL THEN
    SELECT et.id
    INTO v_tenant_id
    FROM public.email_campaigns AS ec
    JOIN public.email_tenants AS et
      ON et.merchant_id = ec.merchant_id
    WHERE ec.id = v_campaign_id;
  END IF;

  IF p_event_type = 'permanent_bounce'
    AND v_tenant_id IS NOT NULL
    AND v_sent_count >= 50
    AND (v_permanent_bounce_count::numeric / v_sent_count::numeric) > 0.05
  THEN
    UPDATE public.email_tenants
    SET
      reputation_status = 'paused',
      reputation_pause_reason = 'Auto-paused: hard bounce rate exceeded 5%',
      updated_at = now()
    WHERE id = v_tenant_id;
    v_tenant_paused := true;
  ELSIF p_event_type = 'complaint'
    AND v_tenant_id IS NOT NULL
    AND v_sent_count >= 100
    AND (v_complaint_count::numeric / v_sent_count::numeric) > 0.001
  THEN
    UPDATE public.email_tenants
    SET
      reputation_status = 'paused',
      reputation_pause_reason = 'Auto-paused: spam complaint rate exceeded 0.1%',
      updated_at = now()
    WHERE id = v_tenant_id;
    v_tenant_paused := true;
  END IF;

  RETURN QUERY SELECT
    true,
    v_tenant_id,
    v_sent_count,
    v_delivered_count,
    v_bounce_count,
    v_permanent_bounce_count,
    v_complaint_count,
    v_unsubscribe_count,
    v_tenant_paused;
END;
$$;

REVOKE ALL ON FUNCTION public.record_email_campaign_delivery_event(text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_email_campaign_delivery_event(text, uuid, uuid, text) TO service_role;

-- Atomically lock the merchant's email_tenants row, enforce daily/monthly
-- tenant-wide quotas (including concurrent in-flight processing rows across
-- all campaigns), and claim a single delivery row in one transaction.
CREATE OR REPLACE FUNCTION public.claim_email_campaign_delivery_with_quota(
  p_campaign_id uuid,
  p_merchant_id uuid,
  p_recipient_email text,
  p_recipient_name text DEFAULT NULL
)
RETURNS TABLE (
  outcome text,
  claimed boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(p_recipient_email));
  v_reputation_status text;
  v_daily_limit integer;
  v_monthly_limit integer;
  v_start_of_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_start_of_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_day_used integer;
  v_month_used integer;
  v_existing_id uuid;
  v_existing_status text;
  v_existing_updated_at timestamptz;
  v_existing_ses_message_id text;
  v_lease_cutoff timestamptz := now() - interval '15 minutes';
  v_is_stale_processing boolean := false;
BEGIN
  SELECT
    et.reputation_status,
    et.daily_warmup_limit,
    et.monthly_send_limit
  INTO
    v_reputation_status,
    v_daily_limit,
    v_monthly_limit
  FROM public.email_tenants AS et
  WHERE et.merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Email tenant not found for merchant %', p_merchant_id;
  END IF;

  IF v_reputation_status = 'paused' THEN
    RETURN QUERY SELECT 'paused'::text, false;
    RETURN;
  END IF;

  SELECT id, status, updated_at, ses_message_id
  INTO v_existing_id, v_existing_status, v_existing_updated_at, v_existing_ses_message_id
  FROM public.email_campaign_deliveries
  WHERE campaign_id = p_campaign_id
    AND recipient_email = v_email
  FOR UPDATE;

  v_is_stale_processing := (
    v_existing_status = 'processing'
    AND v_existing_ses_message_id IS NULL
    AND v_existing_updated_at < v_lease_cutoff
  );

  IF v_existing_id IS NOT NULL
    AND v_existing_status NOT IN ('pending', 'failed')
    AND NOT v_is_stale_processing
  THEN
    RETURN QUERY SELECT 'already_processed'::text, false;
    RETURN;
  END IF;

  SELECT count(*)::integer
  INTO v_day_used
  FROM public.email_campaign_deliveries
  WHERE merchant_id = p_merchant_id
    AND (
      (sent_at IS NOT NULL AND sent_at >= v_start_of_day)
      OR (
        status = 'processing'
        AND updated_at >= GREATEST(v_start_of_day, v_lease_cutoff)
      )
    );

  IF v_day_used >= v_daily_limit THEN
    RETURN QUERY SELECT 'quota_reached'::text, false;
    RETURN;
  END IF;

  SELECT count(*)::integer
  INTO v_month_used
  FROM public.email_campaign_deliveries
  WHERE merchant_id = p_merchant_id
    AND (
      (sent_at IS NOT NULL AND sent_at >= v_start_of_month)
      OR (
        status = 'processing'
        AND updated_at >= GREATEST(v_start_of_month, v_lease_cutoff)
      )
    );

  IF v_month_used >= v_monthly_limit THEN
    RETURN QUERY SELECT 'quota_reached'::text, false;
    RETURN;
  END IF;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.email_campaign_deliveries
    SET
      status = 'processing',
      recipient_name = COALESCE(p_recipient_name, recipient_name),
      updated_at = now()
    WHERE id = v_existing_id;
  ELSE
    INSERT INTO public.email_campaign_deliveries (
      campaign_id,
      merchant_id,
      recipient_email,
      recipient_name,
      status,
      updated_at
    ) VALUES (
      p_campaign_id,
      p_merchant_id,
      v_email,
      p_recipient_name,
      'processing',
      now()
    );
  END IF;

  RETURN QUERY SELECT 'claimed'::text, true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_email_campaign_delivery_with_quota(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_campaign_delivery_with_quota(uuid, uuid, text, text) TO service_role;
