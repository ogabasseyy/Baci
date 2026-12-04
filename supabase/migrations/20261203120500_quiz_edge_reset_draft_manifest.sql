BEGIN;

CREATE OR REPLACE FUNCTION public.reset_quiz_edge_rooms_draft_v2(
  p_event_id uuid,
  p_merchant_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_event_id IS NULL OR p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'quiz_event_not_found' USING ERRCODE = 'QZ003';
  END IF;

  IF NOT public.check_staff_permission(
    v_actor_id, p_merchant_id, 'marketing', 'edit'
  ) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  -- Serialize with preparation and launch before removing a draft-only pin.
  PERFORM 1
  FROM public.quiz_events
  WHERE id = p_event_id
    AND merchant_id = p_merchant_id
    AND contract_version IN (1, 2)
    AND status = 'draft'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  DELETE FROM private.quiz_edge_event_manifests
  WHERE event_id = p_event_id;

  UPDATE public.quiz_events
  SET backend_mode = 'postgres',
      expected_room_count = NULL,
      admission_settlement_version = 'v1_pg_admissions',
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = p_event_id;
END;
$$;

COMMIT;
