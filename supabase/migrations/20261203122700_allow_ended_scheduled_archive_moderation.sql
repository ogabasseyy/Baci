BEGIN;

-- A pinned event can reach archive staging while still marked scheduled.
-- Match the persisted pre-publication phases rather than requiring a status transition.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'private.block_quiz_manifest_attempt_v3(uuid,text,uuid,uuid,text)'::regprocedure
  );
  old_phase text := $old$SELECT 1 FROM public.quiz_events WHERE id = p_event_id AND status NOT IN ('active', 'completed')$old$;
  eligible_phase text := $new$SELECT 1 FROM public.quiz_events e
    WHERE e.id = p_event_id AND NOT (
      e.status = 'completed'
      OR (e.status IN ('scheduled', 'active') AND e.ends_at IS NOT NULL AND e.ends_at <= clock_timestamp())
    )$new$;
BEGIN
  IF strpos(definition, old_phase) = 0 THEN
    RAISE EXCEPTION 'unexpected manifest moderation phase gate';
  END IF;
  EXECUTE replace(definition, old_phase, eligible_phase);
END;
$migration$;

COMMIT;
