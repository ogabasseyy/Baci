-- Extend the lease-scoped GIGL notification worker activation-reminder RPCs
-- to cover Option B deferred-activation orders (paid + delivered + assured
-- order_items, no active/processing policy yet, and one-time
-- orders.assurance_activation_reminder_sent_at marker), keeping exact RPC
-- signatures and worker grants intact.

CREATE OR REPLACE FUNCTION public.gigl_worker_notification_activation_candidates(
  p_id uuid,
  p_worker_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  lease record;
  result jsonb;
BEGIN
  SELECT * INTO lease
  FROM private.gigl_worker_leased_notification(p_id, p_worker_id);
  IF lease.id IS NULL OR lease.audience IS DISTINCT FROM 'customer'
    OR lease.notification_kind IS DISTINCT FROM 'delivered'
    OR lease.order_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'order_number', o.order_number,
    'customer_id', o.customer_id,
    'shipping_status', o.shipping_status,
    'payment_status', o.payment_status,
    'order_activation_reminder_sent_at', o.assurance_activation_reminder_sent_at,
    'has_assured_items', EXISTS (
      SELECT 1
      FROM public.order_items AS oi
      WHERE oi.order_id = o.id
        AND oi.has_assurance = true
    ),
    'has_active_or_processing_policy', EXISTS (
      SELECT 1
      FROM public.order_insurance_policies AS p
      WHERE p.order_id = o.id
        AND p.status IN ('active', 'processing')
    ),
    'customer_user_id',
      private.gigl_worker_notification_customer_user(o.id),
    'policies', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', policy.id,
        'status', policy.status,
        'claim_status', policy.claim_status
      ))
      FROM public.order_insurance_policies AS policy
      WHERE policy.order_id = o.id
        AND policy.inspection_status = 'pending'
        AND policy.inspection_link IS NOT NULL
        AND policy.activation_reminder_sent_at IS NULL
    ), '[]'::jsonb)
  ) INTO result
  FROM public.orders AS o
  WHERE o.id = lease.order_id AND o.merchant_id = lease.merchant_id;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.gigl_worker_claim_activation_reminder(
  p_id uuid,
  p_worker_id text,
  p_policy_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  lease record;
  claimed boolean;
BEGIN
  SELECT * INTO lease
  FROM private.gigl_worker_leased_notification(p_id, p_worker_id);
  IF lease.id IS NULL OR lease.audience IS DISTINCT FROM 'customer'
    OR lease.notification_kind IS DISTINCT FROM 'delivered'
    OR lease.order_id IS NULL THEN
    RETURN false;
  END IF;

  IF p_policy_id IS NULL THEN
    UPDATE public.orders AS o
    SET assurance_activation_reminder_sent_at = pg_catalog.now()
    WHERE o.id = lease.order_id
      AND o.merchant_id = lease.merchant_id
      AND pg_catalog.lower(coalesce(o.payment_status, '')) = 'paid'
      AND o.assurance_activation_reminder_sent_at IS NULL
      AND EXISTS (
        SELECT 1
        FROM public.order_items AS oi
        WHERE oi.order_id = o.id
          AND oi.has_assurance = true
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.order_insurance_policies AS p
        WHERE p.order_id = o.id
          AND p.status IN ('active', 'processing')
      )
    RETURNING true INTO claimed;
    RETURN coalesce(claimed, false);
  END IF;

  UPDATE public.order_insurance_policies AS policy
  SET activation_reminder_sent_at = pg_catalog.now()
  WHERE policy.id = p_policy_id
    AND policy.order_id = lease.order_id
    AND policy.activation_reminder_sent_at IS NULL
  RETURNING true INTO claimed;
  RETURN coalesce(claimed, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.gigl_worker_release_activation_reminders(
  p_id uuid,
  p_worker_id text,
  p_policy_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  lease record;
  released integer;
BEGIN
  SELECT * INTO lease
  FROM private.gigl_worker_leased_notification(p_id, p_worker_id);
  IF lease.id IS NULL OR lease.audience IS DISTINCT FROM 'customer'
    OR lease.notification_kind IS DISTINCT FROM 'delivered'
    OR lease.order_id IS NULL OR p_policy_ids IS NULL
    OR pg_catalog.cardinality(p_policy_ids) > 100 THEN
    RETURN 0;
  END IF;

  IF pg_catalog.cardinality(p_policy_ids) = 0 THEN
    UPDATE public.orders AS o
    SET assurance_activation_reminder_sent_at = NULL
    WHERE o.id = lease.order_id
      AND o.merchant_id = lease.merchant_id
      AND o.assurance_activation_reminder_sent_at IS NOT NULL;
    GET DIAGNOSTICS released = ROW_COUNT;
    RETURN released;
  END IF;

  UPDATE public.order_insurance_policies AS policy
  SET activation_reminder_sent_at = NULL
  WHERE policy.id = ANY (p_policy_ids)
    AND policy.order_id = lease.order_id;
  GET DIAGNOSTICS released = ROW_COUNT;
  RETURN released;
END;
$$;

ALTER FUNCTION public.gigl_worker_notification_activation_candidates(uuid, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.gigl_worker_notification_activation_candidates(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gigl_worker_notification_activation_candidates(uuid, text)
  TO gigl_tracking_worker;

ALTER FUNCTION public.gigl_worker_claim_activation_reminder(uuid, text, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.gigl_worker_claim_activation_reminder(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gigl_worker_claim_activation_reminder(uuid, text, uuid)
  TO gigl_tracking_worker;

ALTER FUNCTION public.gigl_worker_release_activation_reminders(uuid, text, uuid[])
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.gigl_worker_release_activation_reminders(uuid, text, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gigl_worker_release_activation_reminders(uuid, text, uuid[])
  TO gigl_tracking_worker;
