BEGIN;

ALTER TABLE private.quiz_archive_activation_privacy
  ADD COLUMN revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  ADD COLUMN sealed_at timestamptz;

CREATE FUNCTION private.quiz_archive_activation_privacy_subjects_v3(p_event_id uuid, p_merchant_id uuid)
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
  SELECT 'deletedCustomer', c.id FROM public.customers c
  WHERE c.merchant_id = p_merchant_id AND c.deleted_at IS NOT NULL
  UNION ALL
  SELECT 'deletedCustomer', t.customer_id FROM public.quiz_deleted_customer_tombstones t
  WHERE t.merchant_id = p_merchant_id
  UNION ALL
  SELECT 'suppressedAttempt', s.attempt_id FROM public.quiz_edge_effective_identity_suppressions s
  WHERE s.event_id = p_event_id;
$$;
REVOKE ALL ON FUNCTION private.quiz_archive_activation_privacy_subjects_v3(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)'::regprocedure
  );
  source_start integer := strpos(definition, 'SELECT p_event_id, ''blockedAttempt'', a.id');
  source_end integer := strpos(definition, 'ON CONFLICT (event_id, page_key) DO NOTHING');
  projection text := $old$'blockedAttemptIds', COALESCE$old$;
  with_revision text := $new$'revision', (SELECT revision FROM private.quiz_archive_activation_privacy WHERE event_id = p_event_id),
    'blockedAttemptIds', COALESCE$new$;
BEGIN
  IF source_start = 0 OR source_end <= source_start OR strpos(definition, projection) = 0 THEN
    RAISE EXCEPTION 'unexpected archive activation privacy page definition';
  END IF;
  definition := overlay(definition placing
    E'SELECT p_event_id, source.kind, source.subject\n      FROM private.quiz_archive_activation_privacy_subjects_v3(p_event_id, merchant) source\n    '
    from source_start for source_end - source_start);
  EXECUTE replace(definition, projection, with_revision);
END;
$migration$;

CREATE FUNCTION public.seal_quiz_archive_activation_privacy_v3(
  p_event_id uuid, p_publication_version text, p_applied_revision integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  merchant uuid;
  pin private.quiz_archive_activation_privacy;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  IF p_applied_revision IS NULL OR p_applied_revision < 0 THEN RAISE invalid_parameter_value; END IF;

  -- Share the initial page lock so concurrent checks cannot advance or seal the
  -- same revision while another worker is collecting its pages.
  SELECT e.merchant_id INTO merchant FROM public.quiz_events e
    JOIN private.quiz_edge_award_receipts receipt ON receipt.event_id = e.id
    WHERE e.id = p_event_id AND e.status = 'completed' AND e.backend_mode = 'edge_rooms'
      AND e.admission_settlement_version = 'v2_edge_manifest'
      AND receipt.publication_version = p_publication_version AND receipt.activated_at IS NOT NULL
    FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;

  SELECT * INTO pin FROM private.quiz_archive_activation_privacy WHERE event_id = p_event_id;
  IF NOT FOUND OR p_applied_revision > pin.revision THEN RAISE invalid_parameter_value; END IF;
  IF p_applied_revision < pin.revision THEN
    RETURN jsonb_build_object('sealed', false, 'revision', pin.revision);
  END IF;
  IF pin.sealed_at IS NOT NULL THEN
    RETURN jsonb_build_object('sealed', true, 'revision', pin.revision);
  END IF;

  -- Capture a bounded additive delta from one MVCC view of all sources.
  -- The first zero-addition view is the publication cutoff. The persisted
  -- seal makes retries stable even if source restrictions change afterward.
  WITH additions AS (
    INSERT INTO private.quiz_archive_activation_privacy_items(event_id, kind, subject)
    SELECT p_event_id, source.kind, source.subject
    FROM private.quiz_archive_activation_privacy_subjects_v3(p_event_id, merchant) source
    WHERE NOT EXISTS (
      SELECT 1 FROM private.quiz_archive_activation_privacy_items item
      WHERE item.event_id = p_event_id AND item.page_key = source.kind || ':' || source.subject::text
    )
    LIMIT 500
    ON CONFLICT (event_id, page_key) DO NOTHING
    RETURNING 1
  )
  UPDATE private.quiz_archive_activation_privacy snapshot
  SET revision = snapshot.revision + CASE WHEN EXISTS (SELECT 1 FROM additions) THEN 1 ELSE 0 END,
      sealed_at = CASE WHEN NOT EXISTS (SELECT 1 FROM additions) THEN clock_timestamp() END
  WHERE snapshot.event_id = p_event_id
  RETURNING snapshot.* INTO pin;

  RETURN jsonb_build_object('sealed', pin.sealed_at IS NOT NULL, 'revision', pin.revision);
END;
$$;
REVOKE ALL ON FUNCTION public.seal_quiz_archive_activation_privacy_v3(uuid,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.seal_quiz_archive_activation_privacy_v3(uuid,text,integer)
  TO quiz_edge_batch_worker;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.enforce_gigl_tracking_worker_request_scope()'::regprocedure);
  anchor text := '''/rpc/read_quiz_archive_activation_privacy_v3'',';
BEGIN
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'unexpected archive worker request guard'; END IF;
  EXECUTE replace(definition, anchor, anchor || '''/rpc/seal_quiz_archive_activation_privacy_v3'',');
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
