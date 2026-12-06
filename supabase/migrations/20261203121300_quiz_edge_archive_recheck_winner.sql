BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.activate_quiz_edge_archive_v3(uuid,text)'::regprocedure);
  anchor text := $old$SELECT a.customer_id INTO STRICT winner_customer_id FROM public.quiz_attempts a
    WHERE a.id = winner_id AND a.event_id = e.id;
    PERFORM private.transfer_quiz_prize_to_winner_v2(e.id, winner_id, winner_customer_id);$old$;
  recheck text := $new$-- Serialize eligibility changes against activation. The event is already locked.
    SELECT a.customer_id INTO winner_customer_id FROM public.quiz_attempts a
    WHERE a.id = winner_id AND a.event_id = e.id FOR UPDATE;
    PERFORM 1 FROM public.customers c WHERE c.id = winner_customer_id FOR SHARE;
    PERFORM 1 FROM auth.users u JOIN public.customers c ON c.user_id = u.id
    WHERE c.id = winner_customer_id FOR SHARE OF u;
    PERFORM 1 FROM public.quiz_event_admissions a
    WHERE a.event_id = e.id AND a.customer_id = winner_customer_id FOR SHARE;
    PERFORM 1 FROM public.quiz_attempt_signal_flags f WHERE f.attempt_id = winner_id FOR SHARE;
    IF winner_customer_id IS NULL OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(private.quiz_edge_prize_exclusions_v3(
        e.id,
        jsonb_build_array(jsonb_build_object('attemptId', winner_id, 'customerId', winner_customer_id))
      ) -> 'excludedAttemptIds')
    ) THEN
      RETURN jsonb_build_object(
        'archivePublicationVersion', receipt.publication_version,
        'archiveReadyForActivation', false,
        'archiveBlockedReason', 'winner_ineligible'
      );
    END IF;
    PERFORM private.transfer_quiz_prize_to_winner_v2(e.id, winner_id, winner_customer_id);$new$;
BEGIN
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'unexpected archive activation function'; END IF;
  EXECUTE replace(definition, anchor, recheck);
END;
$migration$;

COMMIT;
