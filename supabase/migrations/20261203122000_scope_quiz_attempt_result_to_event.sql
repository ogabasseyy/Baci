-- Retain the original projection for existing callers. Explicitly scoped
-- readers must match both the event and an attempt owned by the caller.
CREATE FUNCTION public.get_quiz_attempt_result_v2(
  p_attempt_id uuid,
  p_event_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.quiz_attempts AS attempt
    JOIN public.customers AS customer ON customer.id = attempt.customer_id
    WHERE attempt.id = p_attempt_id
      AND attempt.event_id = p_event_id
      AND customer.user_id = auth.uid()
      AND customer.deleted_at IS NULL
  ) THEN
    RETURN pg_catalog.jsonb_build_object(
      'attemptId', p_attempt_id,
      'availability', 'unavailable',
      'reason', 'not_found'
    );
  END IF;

  RETURN public.get_quiz_attempt_result_v2(p_attempt_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_quiz_attempt_result_v2(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_quiz_attempt_result_v2(uuid, uuid)
  TO authenticated, service_role;
