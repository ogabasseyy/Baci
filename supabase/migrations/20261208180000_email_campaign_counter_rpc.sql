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

REVOKE ALL ON FUNCTION public.increment_email_campaign_counter(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_email_campaign_counter(uuid, text) TO service_role;
