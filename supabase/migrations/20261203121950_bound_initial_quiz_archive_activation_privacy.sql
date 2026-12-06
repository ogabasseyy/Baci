BEGIN;

-- Keep the first event-lock transaction bounded. The publication seal checks
-- for omitted or newly added restrictions in subsequent bounded revisions.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)'::regprocedure
  );
  anchor text := $old$FROM private.quiz_archive_activation_privacy_subjects_v3(p_event_id, merchant) source
    ON CONFLICT (event_id, page_key) DO NOTHING$old$;
  bounded text := $new$FROM private.quiz_archive_activation_privacy_subjects_v3(p_event_id, merchant) source
    LIMIT 500
    ON CONFLICT (event_id, page_key) DO NOTHING$new$;
BEGIN
  IF strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'unexpected initial archive activation privacy snapshot definition';
  END IF;
  EXECUTE replace(definition, anchor, bounded);
END;
$migration$;

COMMIT;
