BEGIN;

-- A pass issued before a DOB correction may remain in SecureStore for seven
-- days. Track only a reduction in eligibility for a merchant with a pinned
-- live edge event. This private marker never affects history or result reads.
CREATE TABLE private.quiz_edge_admission_age_blocks (
  customer_id uuid PRIMARY KEY REFERENCES public.customers(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  blocked_at timestamptz NOT NULL
);
CREATE INDEX quiz_edge_admission_age_blocks_merchant_idx
  ON private.quiz_edge_admission_age_blocks (merchant_id, blocked_at);
ALTER TABLE private.quiz_edge_admission_age_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_edge_admission_age_blocks FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.record_quiz_edge_admission_age_block()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  adult_cutoff date := (
    (pg_catalog.statement_timestamp() AT TIME ZONE 'UTC')::date - interval '18 years'
  )::date;
BEGIN
  IF NEW.date_of_birth <= adult_cutoff THEN
    DELETE FROM private.quiz_edge_admission_age_blocks WHERE customer_id = NEW.id;
  ELSIF OLD.date_of_birth <= adult_cutoff AND EXISTS (
    SELECT 1 FROM public.quiz_events event
    WHERE event.merchant_id = NEW.merchant_id AND event.edge_admission_enabled
      AND event.mode = 'live' AND event.status IN ('scheduled', 'active')
      AND event.ends_at > pg_catalog.statement_timestamp()
  ) THEN
    INSERT INTO private.quiz_edge_admission_age_blocks (customer_id, merchant_id, blocked_at)
    VALUES (NEW.id, NEW.merchant_id, pg_catalog.statement_timestamp())
    ON CONFLICT (customer_id) DO UPDATE SET
      merchant_id = EXCLUDED.merchant_id, blocked_at = EXCLUDED.blocked_at;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.record_quiz_edge_admission_age_block()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER record_quiz_edge_admission_age_block
  AFTER UPDATE OF date_of_birth ON public.customers
  FOR EACH ROW WHEN (OLD.date_of_birth IS DISTINCT FROM NEW.date_of_birth)
  EXECUTE FUNCTION private.record_quiz_edge_admission_age_block();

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
      WHERE block.merchant_id = e.merchant_id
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
