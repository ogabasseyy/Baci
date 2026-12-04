BEGIN;

ALTER TABLE private.quiz_archive_activation_privacy
  ADD COLUMN publication_committed_at timestamptz,
  ADD CONSTRAINT quiz_archive_activation_privacy_commit_requires_seal
    CHECK (publication_committed_at IS NULL OR sealed_at IS NOT NULL);

CREATE FUNCTION private.advance_quiz_archive_publication_v3(
  p_event_id uuid, p_publication_version text, p_applied_revision integer, p_commit boolean
) RETURNS private.quiz_archive_activation_privacy LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  merchant uuid;
  pin private.quiz_archive_activation_privacy;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  IF p_applied_revision IS NULL OR p_applied_revision < 0 THEN RAISE invalid_parameter_value; END IF;

  SELECT e.merchant_id INTO merchant FROM public.quiz_events e
    JOIN private.quiz_edge_award_receipts receipt ON receipt.event_id = e.id
    WHERE e.id = p_event_id AND e.status = 'completed' AND e.backend_mode = 'edge_rooms'
      AND e.admission_settlement_version = 'v2_edge_manifest'
      AND receipt.publication_version = p_publication_version AND receipt.activated_at IS NOT NULL
    FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;

  SELECT * INTO pin FROM private.quiz_archive_activation_privacy WHERE event_id = p_event_id;
  IF NOT FOUND OR p_applied_revision > pin.revision THEN RAISE invalid_parameter_value; END IF;
  IF p_applied_revision < pin.revision OR pin.publication_committed_at IS NOT NULL THEN RETURN pin; END IF;

  -- Before publication, provisional and final calls both check the same
  -- authoritative sources. The final commit uses this statement's MVCC view
  -- as its cutoff and never changes the receipt in later calls.
  WITH additions AS (
    INSERT INTO private.quiz_archive_activation_privacy_items(event_id, kind, subject)
    SELECT p_event_id, source.kind, source.subject
    FROM private.quiz_archive_activation_privacy_subjects_v3(p_event_id, merchant) source
    WHERE NOT EXISTS (
      SELECT 1 FROM private.quiz_archive_activation_privacy_items item
      WHERE item.event_id = p_event_id AND item.page_key = source.kind || ':' || source.subject::text
    )
    LIMIT 500
    ON CONFLICT (event_id, page_key) DO NOTHING
    RETURNING 1
  )
  UPDATE private.quiz_archive_activation_privacy snapshot
  SET revision = snapshot.revision + CASE WHEN EXISTS (SELECT 1 FROM additions) THEN 1 ELSE 0 END,
      sealed_at = CASE WHEN NOT EXISTS (SELECT 1 FROM additions)
        THEN coalesce(snapshot.sealed_at, clock_timestamp()) END,
      publication_committed_at = CASE WHEN p_commit AND NOT EXISTS (SELECT 1 FROM additions)
        THEN clock_timestamp() END
  WHERE snapshot.event_id = p_event_id
  RETURNING snapshot.* INTO pin;

  RETURN pin;
END;
$$;
REVOKE ALL ON FUNCTION private.advance_quiz_archive_publication_v3(uuid,text,integer,boolean)
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE OR REPLACE FUNCTION public.seal_quiz_archive_activation_privacy_v3(
  p_event_id uuid, p_publication_version text, p_applied_revision integer
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'sealed', pin.revision = p_applied_revision AND pin.sealed_at IS NOT NULL,
    'revision', pin.revision
  )
  FROM private.advance_quiz_archive_publication_v3(p_event_id, p_publication_version, p_applied_revision, false) pin;
$$;

CREATE FUNCTION public.commit_quiz_archive_publication_v3(
  p_event_id uuid, p_publication_version text, p_applied_revision integer
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'eventId', pin.event_id,
    'publicationVersion', p_publication_version,
    'revision', pin.revision,
    'committed', pin.revision = p_applied_revision AND pin.publication_committed_at IS NOT NULL
  )
  FROM private.advance_quiz_archive_publication_v3(p_event_id, p_publication_version, p_applied_revision, true) pin;
$$;
REVOKE ALL ON FUNCTION public.commit_quiz_archive_publication_v3(uuid,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.commit_quiz_archive_publication_v3(uuid,text,integer)
  TO quiz_edge_batch_worker;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.enforce_gigl_tracking_worker_request_scope()'::regprocedure);
  moderation text := pg_get_functiondef('private.block_quiz_manifest_attempt_v3(uuid,text,uuid,uuid,text)'::regprocedure);
  anchor text := '''/rpc/seal_quiz_archive_activation_privacy_v3'',';
  cutoff text := 'WHERE event_id = p_event_id AND sealed_at IS NOT NULL';
BEGIN
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'unexpected archive worker request guard'; END IF;
  IF strpos(moderation, cutoff) = 0 THEN RAISE EXCEPTION 'unexpected archive moderation cutoff'; END IF;
  EXECUTE replace(definition, anchor, anchor || '''/rpc/commit_quiz_archive_publication_v3'',');
  EXECUTE replace(moderation, cutoff, 'WHERE event_id = p_event_id AND publication_committed_at IS NOT NULL');
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
