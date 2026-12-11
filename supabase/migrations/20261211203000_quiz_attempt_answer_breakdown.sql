-- The ordinary result and question projections continue to omit all answer keys.
CREATE FUNCTION public.get_quiz_attempt_answer_breakdown_v2(
  p_attempt_id uuid,
  p_event_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_event public.quiz_events%ROWTYPE;
  v_scope jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  SELECT event.* INTO v_event
  FROM public.quiz_events AS event
  WHERE event.id = p_event_id
    AND event.contract_version = 2
    AND event.status = 'completed'
    AND event.results_published_at <= pg_catalog.statement_timestamp();
  IF v_event.id IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_event.admission_settlement_version = 'v2_edge_manifest' THEN
    -- The Worker will separately verify that the exact attempt has a retained
    -- final result and that the room transcript belongs to this player.
    SELECT pg_catalog.jsonb_build_object(
      'kind', 'edge',
      'customerId', customer.id,
      'roomId', COALESCE(
        admission.room_id,
        -- Direct Edge player passes never write a SQL admission. Use the
        -- same immutable room assignment as get_quiz_edge_pass_subject_v1.
        manifest.expected_room_ids[
          (pg_catalog.abs(pg_catalog.hashtextextended(
            v_event.id::text || ':' || customer.id::text, 0
          )::numeric) % pg_catalog.cardinality(manifest.expected_room_ids))::integer + 1
        ]
      )
    ) INTO v_scope
    FROM private.quiz_edge_event_manifests AS manifest
    JOIN public.customers AS customer
      ON customer.merchant_id = v_event.merchant_id
      AND customer.user_id = auth.uid()
      AND customer.deleted_at IS NULL
    LEFT JOIN public.quiz_event_admissions AS admission
      ON admission.event_id = manifest.event_id
      AND admission.merchant_id = customer.merchant_id
      AND admission.user_id = customer.user_id
      AND admission.customer_id = customer.id
      AND admission.room_id = ANY(manifest.expected_room_ids)
      AND admission.status = 'admitted'
    WHERE manifest.event_id = v_event.id
      AND manifest.admission_settlement_version = 'v2_edge_manifest'
      AND v_event.backend_mode = 'edge_rooms'
      AND v_event.mode = 'live'
      AND pg_catalog.cardinality(manifest.expected_room_ids) > 0
      AND pg_catalog.statement_timestamp() <
        COALESCE(v_event.edge_persisted_close_at, v_event.ends_at) + interval '168 hours'
    ORDER BY customer.created_at DESC, customer.id DESC
    LIMIT 1;
    RETURN v_scope;
  END IF;

  IF public.get_quiz_attempt_result_v2(p_attempt_id, p_event_id)
      ->> 'availability' IS DISTINCT FROM 'final' THEN
    RETURN NULL;
  END IF;

  RETURN (
    WITH questions AS (
      SELECT
        question.position,
        variant.prompt,
        options.selected_label,
        options.correct_label,
        COALESCE(answer.score_delta > 0, false) AS is_correct,
        -- Postgres stores issued option IDs and the selected hash, but
        -- does not snapshot the question text, labels or correct key.
        (
          options.correct_label IS NOT NULL
          AND options.correct_count = 1
          AND (
            answer.answer_payload ->> 'selected_answer_hash' IS NULL
            OR (options.selected_label IS NOT NULL AND options.selected_count = 1)
          )
          AND COALESCE(answer.score_delta, 0) = CASE
            WHEN answer.answer_payload ->> 'selected_answer_hash' = variant.answer_key_hash
              AND answer.answer_payload ->> 'late' IS DISTINCT FROM 'true'
              AND answer.answer_payload ->> 'timeout' IS DISTINCT FROM 'true'
            THEN 1 ELSE 0
          END
        ) AS consistent
      FROM public.quiz_attempt_questions AS question
      LEFT JOIN public.quiz_question_slots AS slot
        ON slot.id = question.slot_id AND slot.event_id = v_event.id
      LEFT JOIN public.quiz_question_variants AS variant
        ON variant.id = question.variant_id AND variant.slot_id = slot.id
      LEFT JOIN public.quiz_attempt_answers AS answer
        ON answer.attempt_question_id = question.id
      CROSS JOIN LATERAL (
        SELECT
          pg_catalog.min(option.value ->> 'label') FILTER (
            WHERE hash.option_hash = answer.answer_payload ->> 'selected_answer_hash'
          ) AS selected_label,
          pg_catalog.min(option.value ->> 'label') FILTER (
            WHERE hash.option_hash = variant.answer_key_hash
          ) AS correct_label,
          pg_catalog.count(*) FILTER (
            WHERE hash.option_hash = answer.answer_payload ->> 'selected_answer_hash'
          ) AS selected_count,
          pg_catalog.count(*) FILTER (
            WHERE hash.option_hash = variant.answer_key_hash
          ) AS correct_count
        FROM pg_catalog.jsonb_array_elements(variant.options) AS option(value)
        CROSS JOIN LATERAL (
          SELECT public.quiz_answer_key_hash(option.value ->> 'id') AS option_hash
        ) AS hash
        WHERE question.option_order ? (option.value ->> 'id')
      ) AS options
      WHERE question.attempt_id = p_attempt_id
        AND question.issued_at IS NOT NULL
    )
    SELECT pg_catalog.jsonb_build_object(
      'kind', 'postgres',
      'breakdown', pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'questionText', prompt,
          'selectedOptionLabel', selected_label,
          'correctOptionLabel', correct_label,
          'isCorrect', is_correct
        ) ORDER BY position
      )
    )
    FROM questions
    HAVING count(*) > 0 AND pg_catalog.bool_and(consistent)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_quiz_attempt_answer_breakdown_v2(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_quiz_attempt_answer_breakdown_v2(uuid, uuid)
  TO authenticated;
