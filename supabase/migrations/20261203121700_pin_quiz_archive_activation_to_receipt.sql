BEGIN;

-- The receipt records provisional settlement. Keep the event's existing
-- status until activation commits the award and publishes the result.
DO $migration$
DECLARE
  settlement text := pg_get_functiondef(
    'public.settle_quiz_edge_candidates_v3(uuid,text,text[],jsonb,integer,boolean,text)'::regprocedure
  );
  snapshot text := pg_get_functiondef(
    'private.quiz_edge_reconciliation_snapshot_v2(uuid)'::regprocedure
  );
  activation text := pg_get_functiondef(
    'public.activate_quiz_edge_archive_v3(uuid,text)'::regprocedure
  );
  staged_update text := $old$UPDATE public.quiz_events SET status='finalizing', updated_at=clock_timestamp() WHERE id=e.id;$old$;
  snapshot_status text := $old$e.status IN ('finalizing', 'completed')$old$;
  snapshot_receipt_state text := $new$(
          (e.status IN ('scheduled', 'active')
            AND e.ends_at <= statement_timestamp()
            AND e.results_published_at IS NULL
            AND receipts.activated_at IS NULL)
          OR (e.status = 'completed'
            AND e.results_published_at IS NOT NULL
            AND receipts.activated_at IS NOT NULL)
        )$new$;
  activation_status text := $old$e.status <> 'finalizing' OR e.results_published_at IS NOT NULL$old$;
  activation_receipt_state text := $new$e.status NOT IN ('scheduled', 'active')
     OR e.ends_at IS NULL OR e.ends_at > clock_timestamp()
     OR e.results_published_at IS NOT NULL OR receipt.activated_at IS NOT NULL$new$;
BEGIN
  IF strpos(settlement, staged_update) = 0
    OR strpos(snapshot, snapshot_status) = 0
    OR strpos(activation, activation_status) = 0 THEN
    RAISE EXCEPTION 'unexpected archive settlement or activation definition';
  END IF;

  EXECUTE replace(settlement, staged_update, '');
  EXECUTE replace(snapshot, snapshot_status, snapshot_receipt_state);
  EXECUTE replace(activation, activation_status, activation_receipt_state);
END;
$migration$;

COMMIT;
