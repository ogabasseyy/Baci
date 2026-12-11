-- A legacy room may mark a late submission timeout=false. Check its actual
-- timestamps against the scoring deadline before it can qualify for a rank.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef(
    'private.quiz_ranked_candidates_v2(uuid)'::regprocedure
  );
  anchor text := $match$ans.item->>'timeout' IS DISTINCT FROM 'true'$match$;
BEGIN
  IF pg_catalog.strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'Missing quiz staging eligibility guard';
  END IF;
  EXECUTE pg_catalog.replace(definition, anchor, anchor || $guard$
            AND (ans.item->>'received_at')::timestamptz >= (ans.item->>'issued_at')::timestamptz
            AND (ans.item->>'received_at')::timestamptz < (
              SELECT CASE WHEN event.settings->>'timer_mode' = 'total_time_only'
                THEN event.ends_at
                ELSE LEAST(event.ends_at, (ans.item->>'issued_at')::timestamptz
                  + pg_catalog.make_interval(secs => event.time_per_question_seconds))
              END
              FROM public.quiz_events AS event WHERE event.id = staged.event_id
            )$guard$);
END;
$migration$;
