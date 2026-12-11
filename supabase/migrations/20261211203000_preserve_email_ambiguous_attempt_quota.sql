-- Keep provider attempts with uncertain outcomes reserved until reconciliation.
-- Only a claim whose provider request never started expires after 15 minutes.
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
  v_existing_send_started_at timestamptz;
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

  SELECT id, status, updated_at, ses_message_id, send_started_at
  INTO v_existing_id, v_existing_status, v_existing_updated_at, v_existing_ses_message_id, v_existing_send_started_at
  FROM public.email_campaign_deliveries
  WHERE campaign_id = p_campaign_id
    AND recipient_email = v_email
  FOR UPDATE;

  v_is_stale_processing := (
    v_existing_status = 'processing'
    AND v_existing_ses_message_id IS NULL
    AND v_existing_send_started_at IS NULL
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
        AND (
          send_started_at >= v_start_of_day
          OR (
            send_started_at IS NULL
            AND updated_at >= GREATEST(v_start_of_day, v_lease_cutoff)
          )
        )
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
        AND (
          send_started_at >= v_start_of_month
          OR (
            send_started_at IS NULL
            AND updated_at >= GREATEST(v_start_of_month, v_lease_cutoff)
          )
        )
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
