-- Only new starts need room for a complete question. Keep both existing
-- resume paths, advisory locking, route proofs and backend checks intact.
DO $migration$
DECLARE
  v_def text;
  v_anchor text := $old$  IF v_now >= v_event.ends_at THEN
    RAISE EXCEPTION 'quiz_event_not_open' USING ERRCODE = 'QZ002';
  END IF;

  INSERT INTO public.quiz_attempts ($old$;
  v_cutoff text := 'v_now + pg_catalog.make_interval(secs => v_event.time_per_question_seconds) > v_event.ends_at';
  -- Incorrect choices count as participation. Synthesized timeouts do not.
  v_answer text := $answer$EXISTS (
        SELECT 1
        FROM public.quiz_attempt_questions AS question
        JOIN public.quiz_attempt_answers AS answer ON answer.attempt_question_id = question.id
        WHERE question.attempt_id = a.id
          AND answer.answer_payload->>'timeout' IS DISTINCT FROM 'true'
          AND NULLIF(answer.answer_payload->>'selected_answer_hash', '') IS NOT NULL
      )$answer$;
  v_rank_filter text;
BEGIN
  v_def := pg_catalog.pg_get_functiondef(
    'private.start_quiz_attempt_v2_core(uuid,text,text,boolean,uuid,text,text,jsonb,uuid,boolean)'::regprocedure
  );
  IF pg_catalog.strpos(v_def, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Unexpected quiz start guard';
  END IF;
  EXECUTE pg_catalog.replace(v_def, v_anchor,
    pg_catalog.replace(v_anchor, 'v_now >= v_event.ends_at', v_cutoff));

  v_def := pg_catalog.pg_get_functiondef('private.refresh_quiz_live_standing_v2()'::regprocedure);
  v_anchor := '  v_elapsed := pg_catalog.floor(';
  IF pg_catalog.strpos(v_def, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Unexpected live standings trigger';
  END IF;
  EXECUTE pg_catalog.replace(v_def, v_anchor,
    '  IF NOT ' || pg_catalog.replace(v_answer, 'a.id', 'NEW.id') || ' THEN
    RETURN NEW;
  END IF;

' || v_anchor);

  -- Stage 1 edge settlement writes canonical attempts before it backfills
  -- answers. Use the event-scoped staging key during that interval. Filter
  -- before DISTINCT ON and row_number so empty retries cannot claim a prize
  -- or outrank an actual zero-score submission. Leave published rows intact.
  v_def := pg_catalog.pg_get_functiondef('private.quiz_ranked_candidates_v2(uuid)'::regprocedure);
  v_anchor := '      AND a.submitted_at IS NOT NULL';
  IF pg_catalog.strpos(v_def, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Unexpected quiz ranking query';
  END IF;
  v_rank_filter := v_anchor || '
      AND (' || v_answer || $edge$
        OR (a.backend_mode = 'edge_rooms' AND EXISTS (
          SELECT 1
          FROM private.quiz_edge_attempt_staging AS staged
          CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(staged.answers) AS ans(item)
          WHERE staged.event_id = a.event_id AND staged.attempt_id = a.id
            AND ans.item->>'timeout' IS DISTINCT FROM 'true'
            AND (NULLIF(ans.item->>'raw_answer', '') IS NOT NULL
              OR NULLIF(ans.item->>'selected_answer_hash', '') IS NOT NULL)
        ))
      )$edge$;
  EXECUTE pg_catalog.replace(v_def, v_anchor, v_rank_filter);
END;
$migration$;
