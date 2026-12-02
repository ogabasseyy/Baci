-- Carry signed device_hash through edge attempt staging so edge-only admissions
-- (with no quiz_event_admissions row) still populate public.quiz_attempt_devices
-- during final materialization and succeed in resume_quiz_attempt_v2.

ALTER TABLE private.quiz_edge_attempt_staging
  ADD COLUMN IF NOT EXISTS device_hash text;

ALTER TABLE private.quiz_edge_attempt_staging
  DROP CONSTRAINT IF EXISTS quiz_edge_attempt_staging_device_hash_check;

ALTER TABLE private.quiz_edge_attempt_staging
  ADD CONSTRAINT quiz_edge_attempt_staging_device_hash_check
  CHECK (device_hash IS NULL OR device_hash ~ '^[0-9a-f]{64}$');

CREATE OR REPLACE FUNCTION public.ingest_quiz_edge_attempt_batch_v2(
  p_event_id uuid,
  p_room_id text,
  p_batch_id text,
  p_batch_checksum_sha256 text,
  p_attempt_count integer,
  p_answer_count integer,
  p_attempts jsonb,
  p_part_index integer DEFAULT 0,
  p_total_parts integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_attempts_inserted integer := 0;
  v_backend_mode text;
  v_batch_row_count integer := 0;
  v_existing_checksum text;
  v_existing_part_count integer;
  v_part record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN
    RAISE EXCEPTION 'quiz edge batch worker capability required'
      USING ERRCODE = '42501';
  END IF;

  IF p_event_id IS NULL
    OR NULLIF(pg_catalog.btrim(p_room_id), '') IS NULL
    OR NULLIF(pg_catalog.btrim(p_batch_id), '') IS NULL
    OR p_batch_checksum_sha256 IS NULL
    OR p_batch_checksum_sha256 !~ '^[0-9a-f]{64}$'
    OR p_attempt_count IS NULL OR p_attempt_count < 0
    OR p_answer_count IS NULL OR p_answer_count < 0
    OR p_part_index IS NULL OR p_part_index < 0
    OR p_total_parts IS NULL OR p_total_parts < 1
    OR p_part_index >= p_total_parts
    OR p_attempts IS NULL
    OR pg_catalog.jsonb_typeof(p_attempts) <> 'array' THEN
    RAISE EXCEPTION 'invalid_quiz_edge_batch_payload' USING ERRCODE = '22023';
  END IF;

  SELECT event.backend_mode
  INTO v_backend_mode
  FROM public.quiz_events AS event
  WHERE event.id = p_event_id
  FOR SHARE;

  IF v_backend_mode IS NULL THEN
    RAISE EXCEPTION 'quiz_event_not_found' USING ERRCODE = 'QZ003';
  END IF;
  IF v_backend_mode <> 'edge_rooms' THEN
    RAISE EXCEPTION 'quiz_backend_mode_mismatch' USING ERRCODE = 'QZ062';
  END IF;

  IF p_total_parts = 1 AND pg_catalog.jsonb_array_length(p_attempts) <> p_attempt_count THEN
    RAISE EXCEPTION 'quiz_batch_attempt_count_mismatch' USING ERRCODE = 'QZ066';
  END IF;

  INSERT INTO private.quiz_edge_attempt_batches (
    event_id,
    room_id,
    batch_id,
    part_index,
    total_parts,
    batch_checksum_sha256,
    attempt_count,
    answer_count
  ) VALUES (
    p_event_id,
    pg_catalog.btrim(p_room_id),
    pg_catalog.btrim(p_batch_id),
    p_part_index,
    p_total_parts,
    p_batch_checksum_sha256,
    p_attempt_count,
    p_answer_count
  )
  ON CONFLICT (event_id, room_id, batch_id, part_index) DO NOTHING;

  GET DIAGNOSTICS v_batch_row_count = ROW_COUNT;

  IF v_batch_row_count = 0 THEN
    SELECT b.batch_checksum_sha256, b.total_parts
    INTO v_existing_checksum, v_existing_part_count
    FROM private.quiz_edge_attempt_batches AS b
    WHERE b.event_id = p_event_id
      AND b.room_id = pg_catalog.btrim(p_room_id)
      AND b.batch_id = pg_catalog.btrim(p_batch_id)
      AND b.part_index = p_part_index;

    IF v_existing_checksum IS DISTINCT FROM p_batch_checksum_sha256
      OR v_existing_part_count IS DISTINCT FROM p_total_parts THEN
      RAISE EXCEPTION 'quiz_batch_checksum_mismatch' USING ERRCODE = 'QZ066';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'ingested', false,
      'duplicate', true,
      'attemptsInserted', 0
    );
  END IF;

  IF p_total_parts = 1 THEN
    INSERT INTO private.quiz_edge_attempt_staging (
      event_id,
      attempt_id,
      admission_id,
      room_id,
      batch_id,
      customer_id,
      device_hash,
      attempt_number,
      integrity_tier,
      leaderboard_username,
      rules_version,
      terms_accepted_at,
      app_version,
      platform,
      start_request_id,
      started_at,
      submitted_at,
      close_reason,
      bundle_checksum_sha256,
      answers
    )
    SELECT
      p_event_id,
      item.attempt_id,
      adm.id,
      pg_catalog.btrim(p_room_id),
      pg_catalog.btrim(p_batch_id),
      cust.id,
      CASE WHEN item.device_hash ~ '^[0-9a-f]{64}$' THEN item.device_hash ELSE NULL END,
      COALESCE(item.attempt_number, 1),
      COALESCE(NULLIF(pg_catalog.btrim(item.integrity_tier), ''), 'unknown'),
      item.leaderboard_username,
      item.rules_version,
      item.terms_accepted_at,
      item.app_version,
      item.platform,
      item.start_request_id,
      item.started_at,
      item.submitted_at,
      item.close_reason,
      item.bundle_checksum_sha256,
      COALESCE(item.answers, '[]'::jsonb)
    FROM pg_catalog.jsonb_to_recordset(p_attempts) AS item(
      attempt_id uuid,
      admission_id uuid,
      customer_id uuid,
      device_hash text,
      attempt_number integer,
      integrity_tier text,
      leaderboard_username text,
      rules_version text,
      terms_accepted_at timestamptz,
      app_version text,
      platform text,
      start_request_id uuid,
      started_at timestamptz,
      submitted_at timestamptz,
      close_reason text,
      bundle_checksum_sha256 text,
      answers jsonb
    )
    LEFT JOIN public.customers AS cust
      ON cust.id = item.customer_id
    LEFT JOIN public.quiz_event_admissions AS adm
      ON adm.id = item.admission_id
    ON CONFLICT (event_id, attempt_id) DO UPDATE
    SET answers = (
      SELECT COALESCE(
        pg_catalog.jsonb_agg(dedup.elem ORDER BY (dedup.elem ->> 'position')::integer),
        '[]'::jsonb
      )
      FROM (
        SELECT DISTINCT ON ((elem ->> 'position')::integer) elem
        FROM pg_catalog.jsonb_array_elements(
          private.quiz_edge_attempt_staging.answers || EXCLUDED.answers
        ) AS elem
      ) AS dedup
    ),
    submitted_at = COALESCE(
      private.quiz_edge_attempt_staging.submitted_at,
      EXCLUDED.submitted_at
    ),
    device_hash = COALESCE(
      private.quiz_edge_attempt_staging.device_hash,
      EXCLUDED.device_hash
    );

    GET DIAGNOSTICS v_attempts_inserted = ROW_COUNT;

    -- If any merged attempt belonged to an earlier already-scored batch (e.g.
    -- multi-part split bundle arriving across physical batches), invalidate
    -- that batch's scored_at so incremental/final scoring re-scores the merged answers.
    UPDATE private.quiz_edge_attempt_batches AS b
    SET scored_at = NULL,
        scored_attempt_count = NULL
    WHERE b.event_id = p_event_id
      AND b.room_id = pg_catalog.btrim(p_room_id)
      AND b.scored_at IS NOT NULL
      AND b.batch_id IN (
        SELECT s.batch_id
        FROM private.quiz_edge_attempt_staging AS s
        WHERE s.event_id = p_event_id
          AND s.attempt_id IN (
            SELECT (elem ->> 'attempt_id')::uuid
            FROM pg_catalog.jsonb_array_elements(p_attempts) AS elem
          )
      );
  ELSE
    -- Multi-part split bundle path: merge answer arrays deduplicated by position.
    FOR v_part IN
      SELECT
        item.attempt_id,
        adm.id AS admission_id,
        cust.id AS customer_id,
        CASE WHEN item.device_hash ~ '^[0-9a-f]{64}$' THEN item.device_hash ELSE NULL END AS device_hash,
        item.attempt_number,
        item.integrity_tier,
        item.leaderboard_username,
        item.rules_version,
        item.terms_accepted_at,
        item.app_version,
        item.platform,
        item.start_request_id,
        item.started_at,
        item.submitted_at,
        item.close_reason,
        item.bundle_checksum_sha256,
        item.answers
      FROM pg_catalog.jsonb_to_recordset(p_attempts) AS item(
        attempt_id uuid,
        admission_id uuid,
        customer_id uuid,
        device_hash text,
        attempt_number integer,
        integrity_tier text,
        leaderboard_username text,
        rules_version text,
        terms_accepted_at timestamptz,
        app_version text,
        platform text,
        start_request_id uuid,
        started_at timestamptz,
        submitted_at timestamptz,
        close_reason text,
        bundle_checksum_sha256 text,
        answers jsonb
      )
      LEFT JOIN public.customers AS cust
        ON cust.id = item.customer_id
      LEFT JOIN public.quiz_event_admissions AS adm
        ON adm.id = item.admission_id
    LOOP
      INSERT INTO private.quiz_edge_attempt_staging (
        event_id, attempt_id, admission_id, room_id, batch_id, customer_id, device_hash,
        attempt_number, integrity_tier, leaderboard_username, rules_version,
        terms_accepted_at, app_version, platform, start_request_id,
        started_at, submitted_at, close_reason, bundle_checksum_sha256, answers
      ) VALUES (
        p_event_id, v_part.attempt_id, v_part.admission_id,
        pg_catalog.btrim(p_room_id), pg_catalog.btrim(p_batch_id),
        v_part.customer_id, v_part.device_hash, COALESCE(v_part.attempt_number, 1),
        COALESCE(NULLIF(pg_catalog.btrim(v_part.integrity_tier), ''), 'unknown'),
        v_part.leaderboard_username, v_part.rules_version,
        v_part.terms_accepted_at, v_part.app_version, v_part.platform,
        v_part.start_request_id, v_part.started_at, v_part.submitted_at,
        v_part.close_reason, v_part.bundle_checksum_sha256,
        COALESCE(v_part.answers, '[]'::jsonb)
      )
      ON CONFLICT (event_id, attempt_id) DO UPDATE
      SET answers = (
        SELECT COALESCE(
          pg_catalog.jsonb_agg(dedup.elem ORDER BY (dedup.elem ->> 'position')::integer),
          '[]'::jsonb
        )
        FROM (
          SELECT DISTINCT ON ((elem ->> 'position')::integer) elem
          FROM pg_catalog.jsonb_array_elements(
            private.quiz_edge_attempt_staging.answers || EXCLUDED.answers
          ) AS elem
        ) AS dedup
      ),
      submitted_at = COALESCE(
        private.quiz_edge_attempt_staging.submitted_at,
        EXCLUDED.submitted_at
      ),
      device_hash = COALESCE(
        private.quiz_edge_attempt_staging.device_hash,
        EXCLUDED.device_hash
      );

      UPDATE private.quiz_edge_attempt_batches
      SET scored_at = NULL,
          scored_attempt_count = NULL
      WHERE event_id = p_event_id
        AND room_id = pg_catalog.btrim(p_room_id)
        AND batch_id = pg_catalog.btrim(p_batch_id)
        AND scored_at IS NOT NULL;

      v_attempts_inserted := v_attempts_inserted + 1;
    END LOOP;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'ingested', true,
    'duplicate', false,
    'attemptsInserted', v_attempts_inserted
  );
END;
$$;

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
    COALESCE(adm.device_hash, s.device_hash),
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
    AND COALESCE(adm.device_hash, s.device_hash) ~ '^[0-9a-f]{64}$'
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

