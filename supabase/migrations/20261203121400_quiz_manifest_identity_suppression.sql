BEGIN;

-- A manifest-only participant has no canonical PostgreSQL attempt. Record
-- operator decisions sparsely, using the same event + attempt key as the shard.
CREATE TABLE public.quiz_manifest_identity_suppressions (
  event_id uuid NOT NULL REFERENCES public.quiz_events(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  publication_version text NOT NULL CHECK (publication_version ~ '^[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 200),
  suppressed_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  suppressed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id, attempt_id)
);
ALTER TABLE public.quiz_manifest_identity_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quiz_manifest_identity_suppressions
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;
GRANT SELECT ON public.quiz_manifest_identity_suppressions TO service_role;

CREATE FUNCTION private.suppress_quiz_manifest_identity_v3(
  p_event_id uuid, p_publication_version text, p_attempt_id uuid,
  p_actor_id uuid, p_reason text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_actor_id IS NULL OR p_attempt_id IS NULL OR p_reason IS NULL
     OR length(btrim(p_reason)) NOT BETWEEN 3 AND 200 THEN
    RAISE invalid_parameter_value;
  END IF;
  PERFORM 1 FROM public.quiz_events e
    JOIN private.quiz_edge_award_receipts receipt ON receipt.event_id = e.id
    WHERE e.id = p_event_id AND e.backend_mode = 'edge_rooms' AND e.mode = 'live'
      AND e.admission_settlement_version = 'v2_edge_manifest'
      AND e.status = 'completed' AND e.results_published_at IS NOT NULL
      AND receipt.publication_version = p_publication_version
      AND receipt.activated_at IS NOT NULL
    FOR SHARE OF e, receipt;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no activated manifest matching suppression request' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.quiz_manifest_identity_suppressions
    (event_id, attempt_id, publication_version, suppressed_by, reason)
  VALUES (p_event_id, p_attempt_id, p_publication_version, p_actor_id, btrim(p_reason))
  ON CONFLICT (event_id, attempt_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION private.suppress_quiz_manifest_identity_v3(uuid,text,uuid,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;
GRANT EXECUTE ON FUNCTION private.suppress_quiz_manifest_identity_v3(uuid,text,uuid,uuid,text)
  TO service_role;

CREATE VIEW public.quiz_edge_effective_identity_suppressions
WITH (security_invoker = true) AS
  SELECT event_id, attempt_id FROM public.quiz_leaderboard_identity_suppressions
  UNION
  SELECT event_id, attempt_id FROM public.quiz_manifest_identity_suppressions;
REVOKE ALL ON public.quiz_edge_effective_identity_suppressions
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;
GRANT SELECT ON public.quiz_edge_effective_identity_suppressions TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
