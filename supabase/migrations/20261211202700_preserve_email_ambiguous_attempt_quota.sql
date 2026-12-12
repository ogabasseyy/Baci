-- Keep provider attempts with uncertain outcomes reserved until reconciliation.
-- Only a claim whose provider request never started expires after 15 minutes.
-- Test sends share the same tenant quota without affecting campaign analytics.
CREATE TABLE public.email_campaign_test_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  recipient_email text NOT NULL,
  ses_message_id text UNIQUE,
  reserved_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.email_campaign_test_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_campaign_test_reservations FROM PUBLIC, anon, authenticated;
GRANT SELECT (merchant_id, recipient_email, ses_message_id)
  ON public.email_campaign_test_reservations TO email_marketing_worker;
CREATE POLICY email_worker_test_event_read ON public.email_campaign_test_reservations
  FOR SELECT TO email_marketing_worker
  USING (merchant_id = (SELECT public.email_worker_merchant()));
CREATE INDEX idx_email_campaign_test_reservations_merchant_time
  ON public.email_campaign_test_reservations (merchant_id, reserved_at);

CREATE FUNCTION public.email_campaign_quota_usage(p_merchant_id uuid, p_as_of timestamptz)
RETURNS TABLE (day_used integer, month_used integer)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH quota_periods AS (
    SELECT date_trunc('day', p_as_of AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS day_start,
      date_trunc('month', p_as_of AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS month_start
  ), attempts AS (
    SELECT COALESCE(d.sent_at, d.send_started_at, d.updated_at) AS attempted_at
    FROM public.email_campaign_deliveries d CROSS JOIN quota_periods q
    WHERE d.merchant_id = p_merchant_id AND (
      d.sent_at >= q.month_start OR (d.status = 'processing' AND (
        d.send_started_at >= q.month_start
        OR (
          d.send_started_at IS NULL
          AND d.updated_at >= GREATEST(q.month_start, p_as_of - interval '15 minutes')
        )
      ))
    )
    UNION ALL
    SELECT t.reserved_at FROM public.email_campaign_test_reservations t CROSS JOIN quota_periods q
    WHERE t.merchant_id = p_merchant_id AND t.reserved_at >= q.month_start
  )
  SELECT count(*) FILTER (WHERE a.attempted_at >= q.day_start)::integer,
    count(*) FILTER (WHERE a.attempted_at >= q.month_start)::integer
  FROM quota_periods q CROSS JOIN attempts a
  WHERE a.attempted_at <= p_as_of;
$$;
REVOKE ALL ON FUNCTION public.email_campaign_quota_usage(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.email_worker_start_delivery(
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

  UPDATE public.email_campaign_deliveries SET send_started_at = started_at
  WHERE id = delivery_id;
  RETURN started_at;
END;
$$;

REVOKE ALL ON FUNCTION public.email_worker_start_delivery(uuid, uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.email_worker_start_delivery(uuid, uuid, text, uuid)
  TO email_marketing_worker;


-- Reserve before calling SES, even if the provider later rejects a test send.
-- A rejected call cannot be retried indefinitely to probe arbitrary addresses.
CREATE FUNCTION public.reserve_email_campaign_test(
  p_campaign_id uuid, p_merchant_id uuid, p_recipient_email text
)
RETURNS TABLE (outcome text, reservation_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  tenant public.email_tenants%ROWTYPE;
  v_day_used integer;
  v_month_used integer;
  v_reservation_id uuid;
  v_reserved_at timestamptz;
  v_actor_id uuid := auth.uid();
  v_email text := lower(btrim(p_recipient_email));
BEGIN
  IF v_actor_id IS NULL OR v_email IS NULL OR v_email = '' OR NOT EXISTS (
    SELECT 1 FROM public.get_user_access() a
    WHERE a.merchant_id = p_merchant_id AND (
      a.is_owner
      OR a.permissions #> '{full_access,all}' = 'true'::jsonb
      OR a.permissions #> '{*,*}' = 'true'::jsonb
      OR a.permissions #> '{*,edit}' = 'true'::jsonb
      OR a.permissions #> '{marketing,*}' = 'true'::jsonb
      OR a.permissions #> '{marketing,all}' = 'true'::jsonb
      OR a.permissions #> '{marketing,edit}' = 'true'::jsonb
    )
  ) OR NOT EXISTS (
    SELECT 1 FROM public.email_campaigns c
    WHERE c.id = p_campaign_id AND c.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'Campaign test-send permission required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO STRICT tenant FROM public.email_tenants t
  WHERE t.merchant_id = p_merchant_id FOR UPDATE;
  IF tenant.reputation_status = 'paused' THEN
    RETURN QUERY SELECT 'paused'::text, NULL::uuid;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.email_suppressions s
    WHERE lower(s.email) = v_email
      AND (s.merchant_id IS NULL OR s.merchant_id = p_merchant_id)
  ) THEN
    RETURN QUERY SELECT 'suppressed'::text, NULL::uuid;
    RETURN;
  END IF;

  v_reserved_at := clock_timestamp();
  SELECT q.day_used, q.month_used INTO v_day_used, v_month_used
  FROM public.email_campaign_quota_usage(p_merchant_id, v_reserved_at) q;
  IF v_day_used >= tenant.daily_warmup_limit OR v_month_used >= tenant.monthly_send_limit THEN
    RETURN QUERY SELECT 'quota_reached'::text, NULL::uuid;
    RETURN;
  END IF;

  INSERT INTO public.email_campaign_test_reservations (merchant_id, actor_user_id, recipient_email, reserved_at)
  VALUES (p_merchant_id, v_actor_id, v_email, v_reserved_at)
  RETURNING id INTO v_reservation_id;
  RETURN QUERY SELECT 'reserved'::text, v_reservation_id;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_email_campaign_test(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_email_campaign_test(uuid, uuid, text) TO authenticated;

CREATE FUNCTION public.record_email_campaign_test_message(p_reservation_id uuid, p_message_id text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF nullif(btrim(p_message_id), '') IS NULL OR length(p_message_id) > 255 THEN
    RAISE EXCEPTION 'Invalid SES message ID' USING ERRCODE = '22023';
  END IF;
  UPDATE public.email_campaign_test_reservations r
  SET ses_message_id = p_message_id
  WHERE r.id = p_reservation_id AND r.actor_user_id = auth.uid()
    AND (r.ses_message_id IS NULL OR r.ses_message_id = p_message_id);
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.record_email_campaign_test_message(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_email_campaign_test_message(uuid, text) TO authenticated;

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
  v_day_used integer;
  v_month_used integer;
  v_existing_id uuid;
  v_existing_status text;
  v_existing_updated_at timestamptz;
  v_existing_ses_message_id text;
  v_existing_send_started_at timestamptz;
  v_claimed_at timestamptz;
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

  v_claimed_at := clock_timestamp();
  v_is_stale_processing := (
    v_existing_status = 'processing'
    AND v_existing_ses_message_id IS NULL
    AND v_existing_send_started_at IS NULL
    AND v_existing_updated_at < v_claimed_at - interval '15 minutes'
  );

  IF v_existing_id IS NOT NULL
    AND v_existing_status NOT IN ('pending', 'failed')
    AND NOT v_is_stale_processing
  THEN
    RETURN QUERY SELECT 'already_processed'::text, false;
    RETURN;
  END IF;

  SELECT q.day_used, q.month_used INTO v_day_used, v_month_used
  FROM public.email_campaign_quota_usage(p_merchant_id, v_claimed_at) q;

  IF v_day_used >= v_daily_limit OR v_month_used >= v_monthly_limit THEN
    RETURN QUERY SELECT 'quota_reached'::text, false;
    RETURN;
  END IF;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.email_campaign_deliveries
    SET
      status = 'processing',
      recipient_name = COALESCE(p_recipient_name, recipient_name),
      updated_at = v_claimed_at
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
      v_claimed_at
    );
  END IF;

  RETURN QUERY SELECT 'claimed'::text, true;
END;
$$;
