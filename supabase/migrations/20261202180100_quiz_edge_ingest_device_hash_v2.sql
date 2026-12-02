CREATE OR REPLACE FUNCTION public.ingest_quiz_edge_attempt_batch_v2(
  p_event_id uuid, p_room_id text, p_batch_id text, p_batch_checksum_sha256 text,
  p_attempt_count integer, p_answer_count integer, p_attempts jsonb,
  p_part_index integer DEFAULT 0, p_total_parts integer DEFAULT 1
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
