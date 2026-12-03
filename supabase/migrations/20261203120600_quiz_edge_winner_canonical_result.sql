BEGIN;

-- Keep the ranked product claim on the existing authenticated result RPC. Edge
-- shards own the standings, but the winner needs one canonical origin result.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.settle_quiz_edge_candidates_v3(uuid,text,text[],jsonb,integer,boolean,text)'::regprocedure
  );
  anchor text := 'PERFORM private.transfer_quiz_prize_to_winner_v2(e.id,winner."attemptId",winner."customerId");';
  result_insert text := $insert$
INSERT INTO public.quiz_event_results_v2 (
        event_id, attempt_id, customer_id, rank, score, total_time_seconds,
        total_time_milliseconds, submitted_at, attempt_status
      ) VALUES (
        e.id, winner."attemptId", winner."customerId", 1, winner.score,
        winner."elapsedMs" / 1000.0, winner."elapsedMs",
        to_timestamp(winner."submittedAtMs" / 1000.0), 'scored'
      );
      $insert$;
BEGIN
  IF strpos(definition, anchor) = 0 OR
    strpos(substring(definition FROM strpos(definition, anchor) + length(anchor)), anchor) > 0 THEN
    RAISE EXCEPTION 'unexpected quiz edge settlement transfer';
  END IF;

  EXECUTE replace(definition, anchor, result_insert || anchor);
END;
$migration$;

COMMIT;
