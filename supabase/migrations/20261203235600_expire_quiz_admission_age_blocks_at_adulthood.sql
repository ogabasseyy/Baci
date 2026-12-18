BEGIN;

-- A birthday makes a customer eligible without a profile mutation. Compare
-- current DOB only for the small, indexed set of recent correction markers.
CREATE OR REPLACE FUNCTION public.read_quiz_edge_source_control_v2(p_event_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'confirmedAtMs', floor(extract(epoch FROM statement_timestamp()) * 1000)::bigint,
    'cancelled', e.status = 'cancelled',
    'admissionClosed', e.status NOT IN ('scheduled', 'active') OR e.ends_at <= statement_timestamp()
      OR e.results_published_at IS NOT NULL,
    'admissionAgeBlockedCustomerIds', ARRAY(
      SELECT block.customer_id::text
      FROM private.quiz_edge_admission_age_blocks block
      JOIN public.customers customer
        ON customer.id = block.customer_id AND customer.merchant_id = block.merchant_id
      WHERE block.merchant_id = e.merchant_id
        AND (customer.date_of_birth IS NULL OR customer.date_of_birth >
          ((statement_timestamp() AT TIME ZONE 'UTC')::date - interval '18 years')::date)
        AND block.blocked_at >= statement_timestamp() - interval '7 days'
        AND e.edge_admission_enabled
    ),
    'revokedTesterKeys', ARRAY(
      SELECT e.id::text || ':' || tester.user_id::text FROM public.quiz_event_testers tester
        WHERE tester.event_id = e.id AND tester.revoked_at IS NOT NULL
    ),
    'blockedCustomerKeys', ARRAY(
      SELECT e.id::text || ':' || blocked.customer_id::text
      FROM (
        SELECT a.customer_id FROM public.quiz_event_admissions a
          WHERE a.event_id = e.id AND a.status <> 'admitted'
        UNION
        SELECT c.id FROM auth.users u JOIN public.customers c ON c.user_id = u.id
          WHERE c.merchant_id = e.merchant_id AND u.banned_until > statement_timestamp()
      ) blocked
    ),
    'deletedCustomerIds', ARRAY(
      SELECT t.customer_id FROM public.quiz_deleted_customer_tombstones t
        WHERE t.merchant_id = e.merchant_id AND t.deleted_at >= statement_timestamp() - interval '8 days'
      UNION
      SELECT c.id FROM public.customers c WHERE c.merchant_id = e.merchant_id
        AND c.deleted_at >= statement_timestamp() - interval '8 days'
    ),
    'disqualifiedAttemptIds', ARRAY(
      SELECT a.id FROM public.quiz_attempts a WHERE a.event_id = e.id
        AND (a.status = 'disqualified' OR EXISTS (
          SELECT 1 FROM public.quiz_attempt_signal_flags f WHERE f.attempt_id = a.id AND f.severity = 'block'
        ))
    ),
    'suppressedAttemptIds', ARRAY(
      SELECT s.attempt_id FROM public.quiz_leaderboard_identity_suppressions s
        WHERE s.event_id = e.id AND s.attempt_id IS NOT NULL
    )
  )
  FROM public.quiz_events e JOIN private.quiz_edge_event_manifests manifest ON manifest.event_id = e.id
  WHERE e.id = p_event_id AND manifest.admission_settlement_version = 'v2_edge_manifest'
$$;

COMMIT;
