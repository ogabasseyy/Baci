BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.read_quiz_edge_source_control_v2(uuid)'::regprocedure);
  gate text := $old$OR e.results_published_at IS NOT NULL,$old$;
  approval_gate text := $new$OR e.results_published_at IS NOT NULL
      OR (e.edge_admission_enabled AND e.mode = 'live'
        AND private.quiz_live_prize_regulatory_ready_v2(e.id) IS NOT TRUE),$new$;
BEGIN
  IF strpos(definition, gate) = 0 THEN
    RAISE EXCEPTION 'unexpected quiz edge admission closure projection';
  END IF;

  -- Cached passes and tickets use the same regulatory gate as origin starts.
  -- Report admission closure without changing event cancellation or result access.
  EXECUTE replace(definition, gate, approval_gate);
END;
$migration$;

COMMIT;
