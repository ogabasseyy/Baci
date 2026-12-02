CREATE OR REPLACE FUNCTION private.score_and_materialize_edge_quiz_event_v2(
  p_event_id uuid,
  p_scoring_run_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_attempts_written integer := 0;
  v_event public.quiz_events%ROWTYPE;
  v_existing_run private.quiz_edge_scoring_runs%ROWTYPE;
  v_manifest_checksum text;
  v_persisted_close_at timestamptz;
  v_reconcile jsonb;
  v_results_written integer := 0;
  v_run_id uuid := COALESCE(p_scoring_run_id, gen_random_uuid());
  v_sealed_rooms integer;
  v_tail_res jsonb;
  v_total_attempts integer;
  v_total_batches integer;
BEGIN
  SELECT event.*
  INTO v_event
  FROM public.quiz_events AS event
  WHERE event.id = p_event_id
  FOR UPDATE;

  IF v_event.id IS NULL OR v_event.contract_version <> 2 THEN
    RAISE EXCEPTION 'quiz_event_not_found' USING ERRCODE = 'QZ003';
  END IF;
  IF v_event.backend_mode <> 'edge_rooms' THEN
    RAISE EXCEPTION 'quiz_backend_mode_mismatch' USING ERRCODE = 'QZ062';
  END IF;

  v_reconcile := private.quiz_edge_reconciliation_snapshot_v2(p_event_id);
  IF COALESCE((v_reconcile ->> 'manifestReconciled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'quiz_edge_manifest_not_reconciled'
      USING ERRCODE = 'QZ068',
        DETAIL = v_reconcile::text;
  END IF;

  v_manifest_checksum := v_reconcile ->> 'manifestChecksumSha256';
  v_persisted_close_at := v_event.edge_persisted_close_at;
  v_sealed_rooms := COALESCE((v_reconcile ->> 'sealedRoomCount')::integer, 0);

  SELECT
    COALESCE(pg_catalog.sum(seal.batch_count), 0)::integer,
    COALESCE(pg_catalog.sum(seal.attempt_count), 0)::integer
  INTO v_total_batches, v_total_attempts
  FROM private.quiz_edge_room_seals AS seal
  WHERE seal.event_id = p_event_id;

  SELECT run.*
  INTO v_existing_run
  FROM private.quiz_edge_scoring_runs AS run
  WHERE run.id = v_run_id;

  IF v_existing_run.id IS NOT NULL THEN
    IF v_existing_run.event_id IS DISTINCT FROM p_event_id THEN
      RAISE EXCEPTION 'quiz_scoring_run_event_mismatch' USING ERRCODE = '22023';
    END IF;
    IF v_existing_run.event_id = p_event_id
      AND v_existing_run.status = 'completed'
      AND v_existing_run.manifest_checksum_sha256 = v_manifest_checksum THEN
      RETURN pg_catalog.jsonb_build_object(
        'scoringRunId', v_existing_run.id,
        'eventId', p_event_id,
        'reused', true,
        'attemptsWritten', v_existing_run.attempts_written,
        'questionsWritten', v_existing_run.questions_written,
        'answersWritten', v_existing_run.answers_written,
        'resultsWritten', v_existing_run.results_written,
        'canonicalAnswersBackfillDeferred', true
      );
    END IF;
    UPDATE private.quiz_edge_scoring_runs
    SET status = 'running',
        manifest_checksum_sha256 = v_manifest_checksum,
        persisted_close_at = v_persisted_close_at,
        expected_rooms = COALESCE(v_event.expected_room_count, v_sealed_rooms),
        sealed_rooms = v_sealed_rooms,
        total_batches = v_total_batches,
        total_attempts = v_total_attempts,
        error_code = NULL,
        started_at = pg_catalog.clock_timestamp(),
        completed_at = NULL
    WHERE id = v_run_id;
  ELSE
    INSERT INTO private.quiz_edge_scoring_runs (
      id,
      event_id,
      manifest_checksum_sha256,
      persisted_close_at,
      expected_rooms,
      sealed_rooms,
      total_batches,
      total_attempts,
      status
    ) VALUES (
      v_run_id,
      p_event_id,
      v_manifest_checksum,
      v_persisted_close_at,
      COALESCE(v_event.expected_room_count, v_sealed_rooms),
      v_sealed_rooms,
      v_total_batches,
      v_total_attempts,
      'running'
    );
  END IF;

  -- Mark any older stale 'running' runs as failed before materializing.
  UPDATE private.quiz_edge_scoring_runs
  SET status = 'failed',
      error_code = 'superseded'
  WHERE event_id = p_event_id
    AND id <> v_run_id
    AND status = 'running';

  -- Score only remaining unscored tail batches before materializing attempts/results.
  v_tail_res := private.score_quiz_edge_batches_core_v2(p_event_id, NULL);

  INSERT INTO public.quiz_attempts (
    id,
    event_id,
    customer_id,
    status,
    attempt_number,
    integrity_tier,
    score,
    started_at,
    submitted_at,
    leaderboard_username,
    rules_version,
    terms_accepted_at,
    app_version,
    platform,
    start_request_id,
    backend_mode
  )
  SELECT
    sa.attempt_id,
    sa.event_id,
    sa.customer_id,
    CASE
      WHEN v_event.status = 'cancelled' THEN 'event_cancelled'
      ELSE sa.scored_status
    END,
    sa.attempt_number,
    sa.integrity_tier,
    CASE
      WHEN v_event.status = 'cancelled' THEN 0
      ELSE sa.score
    END,
    sa.started_at,
    CASE
      WHEN sa.close_reason = 'completed' AND sa.submitted_at IS NOT NULL
        THEN sa.submitted_at
      ELSE COALESCE(sa.submitted_at, v_persisted_close_at)
    END,
    sa.leaderboard_username,
    COALESCE(sa.rules_version, v_event.rules_version),
    sa.terms_accepted_at,
    sa.app_version,
    sa.platform,
    sa.start_request_id,
    'edge_rooms'
  FROM private.quiz_edge_scored_attempts AS sa
  WHERE sa.event_id = p_event_id
    AND sa.customer_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.customers AS c
      WHERE c.id = sa.customer_id
    )
  ORDER BY sa.attempt_id
  ON CONFLICT (id) DO UPDATE
  SET score = EXCLUDED.score,
      status = EXCLUDED.status,
      submitted_at = EXCLUDED.submitted_at,
      backend_mode = 'edge_rooms'
  WHERE public.quiz_attempts.score IS DISTINCT FROM EXCLUDED.score
     OR public.quiz_attempts.status IS DISTINCT FROM EXCLUDED.status
     OR public.quiz_attempts.submitted_at IS DISTINCT FROM EXCLUDED.submitted_at
     OR public.quiz_attempts.backend_mode IS DISTINCT FROM 'edge_rooms';

  GET DIAGNOSTICS v_attempts_written = ROW_COUNT;

  -- Preserve device bindings from edge admissions so post-event canonical
  -- recovery (resume_quiz_attempt_v2) succeeds on live events.
  INSERT INTO public.quiz_attempt_devices (
    attempt_id,
    event_id,
    device_hash,
    allowed
  )
  SELECT DISTINCT ON (qa.id)
    qa.id,
    qa.event_id,
    COALESCE(s.device_hash, adm.device_hash),
    true
  FROM public.quiz_attempts AS qa
  JOIN private.quiz_edge_attempt_staging AS s
    ON s.event_id = qa.event_id
   AND s.attempt_id = qa.id
  LEFT JOIN public.quiz_event_admissions AS adm
    ON adm.event_id = qa.event_id
   AND (
     adm.id = s.admission_id
     OR (s.admission_id IS NULL AND adm.customer_id = qa.customer_id)
   )
  WHERE qa.event_id = p_event_id
    AND COALESCE(s.device_hash, adm.device_hash) ~ '^[0-9a-f]{64}$'
  ORDER BY qa.id, adm.created_at DESC NULLS LAST
  ON CONFLICT (attempt_id) DO NOTHING;

  IF v_event.status = 'cancelled' THEN
    DELETE FROM public.quiz_event_results_v2
    WHERE event_id = p_event_id;
    v_results_written := 0;
  ELSE
    v_results_written := private.materialize_quiz_event_results_v2(p_event_id);
  END IF;

  UPDATE private.quiz_edge_scoring_runs
  SET status = 'completed',
      attempts_written = v_attempts_written,
      questions_written = 0,
      answers_written = 0,
      results_written = v_results_written,
      completed_at = pg_catalog.clock_timestamp()
  WHERE id = v_run_id;

  UPDATE public.quiz_events
  SET edge_manifest_checksum_sha256 = v_manifest_checksum,
      edge_completed_scoring_run_id = v_run_id,
      attempts_terminalized_at = COALESCE(
        attempts_terminalized_at,
        v_persisted_close_at
      ),
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = p_event_id;

  RETURN pg_catalog.jsonb_build_object(
    'scoringRunId', v_run_id,
    'eventId', p_event_id,
    'reused', false,
    'manifestChecksumSha256', v_manifest_checksum,
    'persistedCloseAt', v_persisted_close_at,
    'tailBatchesScored', COALESCE((v_tail_res ->> 'batchesScored')::integer, 0),
    'tailAttemptsScored', COALESCE((v_tail_res ->> 'attemptsScored')::integer, 0),
    'attemptsWritten', v_attempts_written,
    'questionsWritten', 0,
    'answersWritten', 0,
    'resultsWritten', v_results_written,
    'canonicalAnswersBackfillDeferred', true
  );
END;
$$;

