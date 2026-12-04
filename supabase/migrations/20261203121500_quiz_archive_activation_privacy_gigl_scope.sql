BEGIN;

CREATE TABLE private.quiz_archive_activation_privacy (
  event_id uuid PRIMARY KEY REFERENCES private.quiz_edge_award_receipts(event_id) ON DELETE CASCADE
);
CREATE TABLE private.quiz_archive_activation_privacy_items (
  event_id uuid NOT NULL REFERENCES private.quiz_archive_activation_privacy(event_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('deletedCustomer', 'suppressedAttempt')),
  subject uuid NOT NULL,
  page_key text COLLATE "C" GENERATED ALWAYS AS (kind || ':' || subject::text) STORED,
  PRIMARY KEY (event_id, page_key)
);
ALTER TABLE private.quiz_archive_activation_privacy ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.quiz_archive_activation_privacy_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_archive_activation_privacy, private.quiz_archive_activation_privacy_items
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE FUNCTION public.read_quiz_archive_activation_privacy_v3(
  p_event_id uuid, p_publication_version text, p_after_key text, p_limit integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  merchant uuid;
  result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN RAISE invalid_parameter_value; END IF;

  SELECT e.merchant_id INTO merchant FROM public.quiz_events e
    JOIN private.quiz_edge_award_receipts receipt ON receipt.event_id = e.id
    WHERE e.id = p_event_id AND e.status = 'completed' AND e.backend_mode = 'edge_rooms'
      AND e.admission_settlement_version = 'v2_edge_manifest'
      AND receipt.publication_version = p_publication_version AND receipt.activated_at IS NOT NULL
    FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;

  IF NOT EXISTS (SELECT 1 FROM private.quiz_archive_activation_privacy WHERE event_id = p_event_id) THEN
    IF p_after_key IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
    INSERT INTO private.quiz_archive_activation_privacy(event_id) VALUES (p_event_id);

    -- Freeze all privacy sources in a single statement so a retry only
    -- advances the cursor through one consistent view of the activation data.
    INSERT INTO private.quiz_archive_activation_privacy_items(event_id, kind, subject)
    SELECT p_event_id, 'deletedCustomer', c.id
      FROM public.customers c WHERE c.merchant_id = merchant AND c.deleted_at IS NOT NULL
    UNION ALL
    SELECT p_event_id, 'deletedCustomer', t.customer_id
      FROM public.quiz_deleted_customer_tombstones t WHERE t.merchant_id = merchant
    UNION ALL
    SELECT p_event_id, 'suppressedAttempt', s.attempt_id
      FROM public.quiz_edge_effective_identity_suppressions s WHERE s.event_id = p_event_id
    ON CONFLICT (event_id, page_key) DO NOTHING;
  END IF;

  IF p_after_key IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM private.quiz_archive_activation_privacy_items WHERE event_id = p_event_id AND page_key = p_after_key
  ) THEN RAISE invalid_parameter_value; END IF;
  WITH items AS MATERIALIZED (
    SELECT page_key, kind, subject FROM private.quiz_archive_activation_privacy_items
      WHERE event_id = p_event_id AND page_key > COALESCE(p_after_key, '') ORDER BY page_key LIMIT p_limit + 1
  ), page AS (
    SELECT * FROM items ORDER BY page_key LIMIT p_limit
  )
  SELECT jsonb_build_object(
    'deletedCustomerIds', COALESCE(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'deletedCustomer'), '[]'::jsonb),
    'suppressedAttemptIds', COALESCE(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'suppressedAttempt'), '[]'::jsonb),
    'nextCursor', CASE WHEN (SELECT count(*) FROM items) > p_limit THEN max(page_key) END
  ) INTO result FROM page;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)
  TO quiz_edge_batch_worker;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.enforce_gigl_tracking_worker_request_scope()'::regprocedure);
  anchor text := '''/rpc/activate_quiz_edge_archive_v3'',';
BEGIN
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'unexpected archive worker request guard'; END IF;
  EXECUTE replace(definition, anchor, anchor || '''/rpc/read_quiz_archive_activation_privacy_v3'',');
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
