BEGIN;

CREATE OR REPLACE FUNCTION private.suppress_quiz_manifest_identity_v3(
  p_event_id uuid, p_publication_version text, p_attempt_id uuid,
  p_actor_id uuid, p_reason text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.quiz_manifest_identity_suppressions;
  reason_text text := btrim(p_reason);
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR p_actor_id IS NULL
    OR private.has_platform_admin_permission_v1(p_actor_id, 'operations.manage') IS DISTINCT FROM true THEN
    RAISE insufficient_privilege;
  END IF;
  IF p_event_id IS NULL OR p_attempt_id IS NULL OR p_publication_version IS NULL
    OR p_publication_version !~ '^[0-9a-f]{64}$'
    OR reason_text IS NULL OR length(reason_text) NOT BETWEEN 3 AND 200 THEN
    RAISE invalid_parameter_value;
  END IF;

  -- Serialize first-write and replay checks and retain suppression after activation.
  PERFORM 1 FROM public.quiz_events e
    JOIN private.quiz_edge_award_receipts receipt ON receipt.event_id = e.id
    WHERE e.id = p_event_id AND e.backend_mode = 'edge_rooms' AND e.mode = 'live'
      AND e.admission_settlement_version = 'v2_edge_manifest'
      AND e.status = 'completed' AND e.results_published_at IS NOT NULL
      AND receipt.publication_version = p_publication_version
      AND receipt.activated_at IS NOT NULL
    FOR UPDATE OF e;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no activated manifest matching suppression request' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO prior FROM public.quiz_manifest_identity_suppressions
    WHERE event_id = p_event_id AND attempt_id = p_attempt_id;
  IF FOUND THEN
    IF prior.publication_version IS DISTINCT FROM p_publication_version
      OR prior.suppressed_by IS DISTINCT FROM p_actor_id
      OR prior.reason IS DISTINCT FROM reason_text THEN
      RAISE EXCEPTION 'conflicting manifest suppression retry' USING ERRCODE = '22023';
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.quiz_manifest_identity_suppressions
    (event_id, attempt_id, publication_version, suppressed_by, reason)
  VALUES (p_event_id, p_attempt_id, p_publication_version, p_actor_id, reason_text);
END;
$$;

COMMIT;
