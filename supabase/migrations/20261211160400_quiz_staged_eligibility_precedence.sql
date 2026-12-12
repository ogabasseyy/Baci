-- Stage 1 backfill clamps pre-issue timestamps. Prefer the original evidence
-- while the event-scoped staging row exists, even for an empty answer array.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef(
    'private.quiz_ranked_candidates_v2(uuid)'::regprocedure
  );
  anchor text := 'WHERE question.attempt_id = a.id';
BEGIN
  IF pg_catalog.strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'Missing canonical quiz eligibility guard';
  END IF;
  EXECUTE pg_catalog.replace(definition, anchor, anchor || $guard$
          AND (a.backend_mode <> 'edge_rooms' OR NOT EXISTS (
            SELECT 1 FROM private.quiz_edge_attempt_staging AS evidence
            WHERE evidence.event_id = a.event_id AND evidence.attempt_id = a.id
          ))$guard$);
END;
$migration$;
