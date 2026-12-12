BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.read_quiz_edge_source_control_v2(uuid)'::regprocedure);
  old_window text := $old$block.blocked_at >= statement_timestamp() - interval '7 days'$old$;
  padded_window text := $new$block.blocked_at >= statement_timestamp() - interval '8 days'$new$;
BEGIN
  IF strpos(definition, old_window) = 0 THEN
    RAISE EXCEPTION 'unexpected quiz admission age marker window';
  END IF;

  -- A pass may be signed after its DOB projection and accepted with origin
  -- clock skew. Keep corrections visible beyond the seven-day pass lifetime.
  EXECUTE replace(definition, old_window, padded_window);
END;
$migration$;

COMMIT;
