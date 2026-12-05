BEGIN;

ALTER TABLE private.quiz_archive_activation_privacy_items
  DROP CONSTRAINT quiz_archive_activation_privacy_items_kind_check,
  ADD CONSTRAINT quiz_archive_activation_privacy_items_kind_check
    CHECK (kind IN ('blockedAttempt', 'blockedCustomer', 'deletedCustomer', 'suppressedAttempt'));

DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)'::regprocedure
  );
  sources text := $old$SELECT p_event_id, 'deletedCustomer', c.id$old$;
  moderated_sources text := $new$SELECT p_event_id, 'blockedAttempt', a.id
      FROM public.quiz_attempts a
      WHERE a.event_id = p_event_id
        AND (a.status = 'disqualified' OR EXISTS (
          SELECT 1 FROM public.quiz_attempt_signal_flags f
          WHERE f.attempt_id = a.id AND f.severity = 'block'
        ))
    UNION ALL
    SELECT p_event_id, 'blockedCustomer', a.customer_id
      FROM public.quiz_event_admissions a
      WHERE a.event_id = p_event_id AND a.status <> 'admitted' AND a.customer_id IS NOT NULL
    UNION ALL
    SELECT p_event_id, 'blockedCustomer', c.id
      FROM public.customers c JOIN auth.users u ON u.id = c.user_id
      WHERE c.merchant_id = merchant AND u.banned_until > statement_timestamp()
    UNION ALL
    SELECT p_event_id, 'deletedCustomer', c.id$new$;
  projection text := $old$'deletedCustomerIds', COALESCE$old$;
  moderated_projection text := $json$'blockedAttemptIds', COALESCE(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'blockedAttempt'), '[]'::jsonb),
    'blockedCustomerIds', COALESCE(jsonb_agg(subject ORDER BY page_key) FILTER (WHERE kind = 'blockedCustomer'), '[]'::jsonb),
    'deletedCustomerIds', COALESCE$json$;
BEGIN
  IF strpos(definition, sources) = 0 OR strpos(definition, projection) = 0 THEN
    RAISE EXCEPTION 'unexpected archive activation privacy definition';
  END IF;
  EXECUTE replace(replace(definition, sources, moderated_sources), projection, moderated_projection);
END;
$migration$;

COMMIT;
