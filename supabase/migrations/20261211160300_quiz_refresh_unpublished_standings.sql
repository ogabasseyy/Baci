-- Replace stale provisional winners, including eligible slower retries.
-- Published boards and Worker-owned standings are outside this repair.
DO $migration$
DECLARE
  target uuid;
BEGIN
  FOR target IN
    SELECT e.id FROM public.quiz_events AS e
    WHERE e.contract_version = 2 AND e.backend_mode = 'postgres'
      AND e.results_published_at IS NULL AND e.status NOT IN ('draft', 'cancelled')
      AND EXISTS (SELECT 1 FROM public.quiz_live_standings_v2 AS s WHERE s.event_id = e.id)
    ORDER BY e.id
    FOR UPDATE
  LOOP
    DELETE FROM public.quiz_live_standings_v2 WHERE event_id = target;
    INSERT INTO public.quiz_live_standings_v2 (
      event_id, customer_id, attempt_id, score, total_time_milliseconds,
      submitted_at, leaderboard_username, attempt_status
    )
    SELECT target, a.customer_id, a.id, COALESCE(a.score, 0),
      pg_catalog.floor(EXTRACT(EPOCH FROM (a.submitted_at - a.started_at)) * 1000)::bigint,
      a.submitted_at, a.leaderboard_username, a.status
    FROM private.quiz_ranked_candidates_v2(target) AS ranked
    JOIN public.quiz_attempts AS a ON a.id = ranked.attempt_id
    WHERE a.event_id = target AND a.backend_mode = 'postgres';
    PERFORM private.refresh_quiz_live_leaderboard_snapshot_v2(target);
  END LOOP;
END;
$migration$;
