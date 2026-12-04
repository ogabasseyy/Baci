BEGIN;

-- Existing snapshots were captured atomically and remain frozen as-is.
ALTER TABLE private.quiz_edge_exclusion_snapshots
  ADD COLUMN capture_complete boolean NOT NULL DEFAULT true;

CREATE FUNCTION private.quiz_edge_exclusion_subjects_v3(p_event_id uuid, p_merchant_id uuid)
RETURNS TABLE (kind text, subject uuid) LANGUAGE sql STABLE AS $$
  SELECT 'blockedAttempt', a.id FROM public.quiz_attempts a
  WHERE a.event_id = p_event_id
    AND (a.status = 'disqualified' OR EXISTS (
      SELECT 1 FROM public.quiz_attempt_signal_flags f
      WHERE f.attempt_id = a.id AND f.severity = 'block'
    ))
  UNION ALL
  SELECT 'blockedCustomer', a.customer_id FROM public.quiz_event_admissions a
  WHERE a.event_id = p_event_id AND a.status <> 'admitted' AND a.customer_id IS NOT NULL
  UNION ALL
  SELECT 'blockedCustomer', c.id FROM public.customers c JOIN auth.users u ON u.id = c.user_id
  WHERE c.merchant_id = p_merchant_id AND u.banned_until > statement_timestamp()
  UNION ALL
  SELECT 'deletedCustomer', t.customer_id FROM public.quiz_deleted_customer_tombstones t
  WHERE t.merchant_id = p_merchant_id
  UNION ALL
  SELECT 'deletedCustomer', c.id FROM public.customers c
  WHERE c.merchant_id = p_merchant_id AND c.deleted_at IS NOT NULL
  UNION ALL
  SELECT 'suppressedAttempt', s.attempt_id FROM public.quiz_leaderboard_identity_suppressions s
  WHERE s.event_id = p_event_id;
$$;
REVOKE ALL ON FUNCTION private.quiz_edge_exclusion_subjects_v3(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE OR REPLACE FUNCTION public.read_quiz_edge_exclusions_v3(
  p_event_id uuid, p_publication_version text, p_after_key text, p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e public.quiz_events;
  manifest private.quiz_edge_event_manifests;
  snapshot private.quiz_edge_exclusion_snapshots;
  remaining_count integer;
  inserted_count integer;
  result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 OR p_publication_version IS NULL
    OR p_publication_version !~ '^[0-9a-f]{64}$' THEN RAISE invalid_parameter_value; END IF;

  SELECT * INTO snapshot FROM private.quiz_edge_exclusion_snapshots WHERE event_id = p_event_id;
  IF NOT FOUND OR NOT snapshot.capture_complete THEN
    IF p_after_key IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
    -- Capture one bounded batch under the same event lock as settlement.
    SELECT * INTO STRICT e FROM public.quiz_events WHERE id = p_event_id FOR UPDATE;
    SELECT * INTO snapshot FROM private.quiz_edge_exclusion_snapshots WHERE event_id = p_event_id;
    IF NOT FOUND THEN
      SELECT * INTO STRICT manifest FROM private.quiz_edge_event_manifests WHERE event_id = p_event_id;
      IF manifest.admission_settlement_version <> 'v2_edge_manifest' OR e.backend_mode <> 'edge_rooms'
        THEN RAISE EXCEPTION 'invalid settlement pin'; END IF;
      PERFORM private.assert_quiz_edge_sealed_version_v3(e, manifest, p_publication_version, e.status = 'cancelled');
      INSERT INTO private.quiz_edge_exclusion_snapshots(event_id, publication_version, capture_complete)
      VALUES (p_event_id, p_publication_version, false) RETURNING * INTO snapshot;
    END IF;
    IF snapshot.publication_version IS DISTINCT FROM p_publication_version
      THEN RAISE EXCEPTION 'conflicting eligibility snapshot version'; END IF;

    IF NOT snapshot.capture_complete THEN
      -- Previously recorded keys are the checkpoint. Look for every unseen
      -- restriction so newly restricted IDs cannot fall behind a source cursor.
      -- At most 501 candidates are buffered and 500 inserted per transaction.
      WITH candidates AS MATERIALIZED (
        SELECT source.kind, source.subject
        FROM private.quiz_edge_exclusion_subjects_v3(p_event_id, e.merchant_id) source
        LEFT JOIN LATERAL (
          SELECT true AS captured FROM private.quiz_edge_exclusion_items item
          WHERE item.event_id = p_event_id AND item.page_key = source.kind || ':' || source.subject::text
          LIMIT 1
        ) checkpoint ON true
        WHERE checkpoint.captured IS NULL
        LIMIT 501
      ), inserted AS (
        INSERT INTO private.quiz_edge_exclusion_items(event_id, kind, subject)
        SELECT p_event_id, kind, subject FROM candidates LIMIT 500
        ON CONFLICT (event_id, page_key) DO NOTHING
        RETURNING 1
      )
      SELECT (SELECT count(*) FROM candidates), (SELECT count(*) FROM inserted)
        INTO remaining_count, inserted_count;
      IF remaining_count > 500 THEN
        IF inserted_count = 0 THEN RAISE EXCEPTION 'eligibility snapshot capture made no progress'; END IF;
        RETURN jsonb_build_object('pending', true);
      END IF;

      -- The final batch sees a complete residual set in one MVCC view. All
      -- observed restrictions stay additive until this point, then freeze.
      UPDATE private.quiz_edge_exclusion_snapshots
      SET capture_complete = true, captured_at = clock_timestamp()
      WHERE event_id = p_event_id;
    END IF;
  END IF;

  IF snapshot.publication_version IS DISTINCT FROM p_publication_version
    THEN RAISE EXCEPTION 'conflicting eligibility snapshot version'; END IF;
  IF p_after_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM private.quiz_edge_exclusion_items WHERE event_id = p_event_id AND page_key = p_after_key
  ) THEN RAISE invalid_parameter_value; END IF;

  WITH candidates AS MATERIALIZED (
    SELECT page_key, kind, subject FROM private.quiz_edge_exclusion_items
    WHERE event_id = p_event_id AND page_key > coalesce(p_after_key, '') ORDER BY page_key LIMIT p_limit + 1
  ), page AS (
    SELECT * FROM candidates ORDER BY page_key LIMIT p_limit
  )
  SELECT jsonb_build_object(
    'blockedAttemptIds', coalesce(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'blockedAttempt'), '[]'::jsonb),
    'blockedCustomerIds', coalesce(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'blockedCustomer'), '[]'::jsonb),
    'deletedCustomerIds', coalesce(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'deletedCustomer'), '[]'::jsonb),
    'suppressedAttemptIds', coalesce(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'suppressedAttempt'), '[]'::jsonb),
    'nextCursor', CASE WHEN (SELECT count(*) FROM candidates) > p_limit THEN max(page_key) END
  ) INTO result FROM page;
  RETURN result;
END;
$$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.settle_quiz_edge_candidates_v3(uuid,text,text[],jsonb,integer,boolean,text)'::regprocedure
  );
  anchor text := $old$WHERE snapshot.event_id=e.id AND snapshot.publication_version=p_publication_version) THEN$old$;
  ready_only text := $new$WHERE snapshot.event_id=e.id AND snapshot.publication_version=p_publication_version
      AND snapshot.capture_complete) THEN$new$;
BEGIN
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'unexpected eligibility snapshot gate'; END IF;
  EXECUTE replace(definition, anchor, ready_only);
END;
$migration$;

COMMIT;
