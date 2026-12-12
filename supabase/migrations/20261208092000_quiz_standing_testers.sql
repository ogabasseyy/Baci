-- Ongoing private-test enrollment is operated through SQL. Player reads and
-- starts continue to use only the existing event-specific tester rows.
CREATE TABLE private.quiz_standing_testers (
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  revoked_at timestamptz,
  PRIMARY KEY (merchant_id, user_id)
);

CREATE INDEX quiz_standing_testers_user_idx ON private.quiz_standing_testers (user_id);
ALTER TABLE private.quiz_standing_testers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.quiz_standing_testers FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE private.quiz_standing_testers IS
  'SQL operator state managed exclusively by private.set_quiz_standing_tester(merchant_id, user_id, enabled). Do not run direct INSERT, UPDATE, or DELETE on this table; direct DML bypasses event backfill, standing revocation, and unpublished-attempt voiding.';

ALTER TABLE public.quiz_event_testers
  ADD COLUMN granted_by_standing_membership boolean NOT NULL DEFAULT false,
  ADD COLUMN revoked_by_standing_membership boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT quiz_event_testers_standing_revocation_check CHECK (
    NOT revoked_by_standing_membership
    OR (granted_by_standing_membership AND revoked_at IS NOT NULL AND revoked_by IS NULL)
  );

-- An explicit event override can replace an existing standing revocation.
-- Record that change even when its caller does not set an actor UUID.
CREATE FUNCTION private.preserve_explicit_quiz_tester_revocation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.revoked_by_standing_membership
    AND NEW.revoked_by_standing_membership
    AND (
      NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
      OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by
    ) THEN
    NEW.revoked_by_standing_membership := false;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.preserve_explicit_quiz_tester_revocation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER preserve_explicit_quiz_tester_revocation
  BEFORE UPDATE OF revoked_at, revoked_by ON public.quiz_event_testers
  FOR EACH ROW EXECUTE FUNCTION private.preserve_explicit_quiz_tester_revocation();

CREATE FUNCTION private.materialize_quiz_standing_testers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.mode <> 'test' OR NEW.contract_version <> 2
    OR NEW.status NOT IN ('draft', 'scheduled', 'active')
    OR NEW.results_published_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.mode = NEW.mode
    AND OLD.contract_version = NEW.contract_version
    AND OLD.merchant_id = NEW.merchant_id
    AND OLD.status IN ('draft', 'scheduled', 'active')
    AND OLD.results_published_at IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.quiz_event_testers (
    event_id, merchant_id, user_id, granted_by_standing_membership
  )
  SELECT NEW.id, NEW.merchant_id, membership.user_id, true
  FROM private.quiz_standing_testers AS membership
  WHERE membership.merchant_id = NEW.merchant_id AND membership.revoked_at IS NULL
  ON CONFLICT (event_id, user_id) DO UPDATE
  SET revoked_at = NULL, revoked_by_standing_membership = false
  WHERE quiz_event_testers.revoked_by_standing_membership;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.materialize_quiz_standing_testers()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER materialize_quiz_standing_testers
  AFTER INSERT OR UPDATE OF mode, contract_version, merchant_id, status, results_published_at
  ON public.quiz_events
  FOR EACH ROW EXECUTE FUNCTION private.materialize_quiz_standing_testers();

CREATE FUNCTION private.set_quiz_standing_tester(
  p_merchant_id uuid,
  p_user_id uuid,
  p_enabled boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_merchant_id IS NULL OR p_user_id IS NULL OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'merchant, user and enabled status are required' USING ERRCODE = '22023';
  END IF;

  -- Serialize this rare operator operation with event creation and transitions.
  -- NOWAIT lets callers retry if an event writer has an open transaction.
  LOCK TABLE public.quiz_events IN SHARE ROW EXCLUSIVE MODE NOWAIT;

  IF p_enabled THEN
    INSERT INTO private.quiz_standing_testers (merchant_id, user_id)
    VALUES (p_merchant_id, p_user_id)
    ON CONFLICT (merchant_id, user_id) DO UPDATE SET revoked_at = NULL;

    INSERT INTO public.quiz_event_testers (
      event_id, merchant_id, user_id, granted_by_standing_membership
    )
    SELECT event.id, event.merchant_id, p_user_id, true
    FROM public.quiz_events AS event
    WHERE event.merchant_id = p_merchant_id AND event.mode = 'test'
      AND event.contract_version = 2 AND event.status IN ('draft', 'scheduled', 'active')
      AND event.results_published_at IS NULL
    ON CONFLICT (event_id, user_id) DO UPDATE
    SET revoked_at = NULL, revoked_by_standing_membership = false
    WHERE quiz_event_testers.revoked_by_standing_membership;
    RETURN;
  END IF;

  UPDATE private.quiz_standing_testers
  SET revoked_at = pg_catalog.clock_timestamp()
  WHERE merchant_id = p_merchant_id AND user_id = p_user_id AND revoked_at IS NULL;

  -- The instant backend locks event then attempt. Preserve the same order and
  -- retry the operator transaction when a player already holds an event lock.
  PERFORM event.id
  FROM public.quiz_events AS event
  JOIN public.quiz_event_testers AS tester ON tester.event_id = event.id
  WHERE tester.merchant_id = p_merchant_id AND tester.user_id = p_user_id
    AND tester.granted_by_standing_membership
    AND event.mode = 'test' AND event.contract_version = 2
    AND event.results_published_at IS NULL
  ORDER BY event.id
  FOR NO KEY UPDATE OF event NOWAIT;

  -- Revoke access even to completed tests, as with event-level removal,
  -- preserving any pre-existing explicit hold on the tester row.
  UPDATE public.quiz_event_testers
  SET revoked_at = pg_catalog.clock_timestamp(),
      revoked_by = NULL,
      revoked_by_standing_membership = true
  WHERE merchant_id = p_merchant_id AND user_id = p_user_id
    AND granted_by_standing_membership AND revoked_at IS NULL;

  -- Leave published results frozen, void unpublished standing attempts
  -- (including those on events that already carried an explicit hold), and
  -- remove their provisional standings so rebuilds exclude them.
  WITH voided_attempts AS (
    UPDATE public.quiz_attempts AS attempt
    SET status = 'tester_revoked'
    FROM public.quiz_event_testers AS tester
    JOIN public.quiz_events AS event ON event.id = tester.event_id,
      public.customers AS customer
    WHERE tester.merchant_id = p_merchant_id AND tester.user_id = p_user_id
      AND tester.granted_by_standing_membership
      AND attempt.event_id = event.id AND attempt.customer_id = customer.id
      AND customer.merchant_id = p_merchant_id AND customer.user_id = p_user_id
      AND event.mode = 'test' AND event.contract_version = 2
      AND event.results_published_at IS NULL
      AND attempt.status IN ('started', 'submitted', 'scored')
    RETURNING attempt.id
  )
  DELETE FROM public.quiz_live_standings_v2 AS standing
  USING voided_attempts
  WHERE standing.attempt_id = voided_attempts.id;
END;
$$;

REVOKE ALL ON FUNCTION private.set_quiz_standing_tester(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON FUNCTION private.set_quiz_standing_tester(uuid, uuid, boolean) IS
  'SQL operator only. Enrollment fills open v2 test events and future test events. Re-enrollment restores eligible standing grants and preserves explicit event revocations. Prior attempts remain in the event attempt history. Retry the transaction on lock_not_available.';

-- Explicit invite redemption supersedes a standing grant and continues to be
-- an independent event-level authorization even if standing access is removed.
CREATE OR REPLACE FUNCTION public.redeem_quiz_test_invite_v2(p_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_invite public.quiz_test_invites%ROWTYPE;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'quiz_auth_required' USING ERRCODE = 'QZ401';
  END IF;
  IF p_token IS NULL OR pg_catalog.length(pg_catalog.btrim(p_token)) < 32 THEN
    RAISE EXCEPTION 'quiz_invite_invalid' USING ERRCODE = 'QZ400';
  END IF;

  SELECT invite.*
  INTO v_invite
  FROM public.quiz_test_invites AS invite
  JOIN public.quiz_events AS event ON event.id = invite.event_id
  WHERE invite.token_digest = pg_catalog.encode(
      extensions.digest(pg_catalog.convert_to(p_token, 'UTF8'), 'sha256'),
      'hex'
    )
    AND invite.used_at IS NULL
    AND invite.revoked_at IS NULL
    AND invite.expires_at > pg_catalog.clock_timestamp()
    AND event.mode = 'test'
    AND event.contract_version = 2
    AND event.status IN ('scheduled', 'active')
    AND event.ends_at > pg_catalog.clock_timestamp()
  FOR UPDATE OF invite;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'quiz_invite_unavailable' USING ERRCODE = 'QZ404';
  END IF;

  INSERT INTO public.quiz_event_testers (
    event_id,
    merchant_id,
    user_id,
    invited_by
  ) VALUES (
    v_invite.event_id,
    v_invite.merchant_id,
    v_caller,
    v_invite.created_by
  )
  ON CONFLICT (event_id, user_id) DO UPDATE
  SET granted_by_standing_membership = false,
      revoked_by_standing_membership = false,
      revoked_at = NULL,
      revoked_by = NULL;

  UPDATE public.quiz_test_invites
  SET used_at = pg_catalog.clock_timestamp(),
      used_by = v_caller
  WHERE id = v_invite.id;

  RETURN v_invite.event_id;
END;
$$;

-- A draft can change from test to live. Keep its test revocation records for
-- a future return to test mode, without exposing them to live edge admission.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef('public.read_quiz_edge_source_control_v2(uuid)'::regprocedure);
  tester_filter text := 'WHERE tester.event_id = e.id AND tester.revoked_at IS NOT NULL';
BEGIN
  IF pg_catalog.strpos(definition, tester_filter) = 0 THEN
    RAISE EXCEPTION 'unexpected quiz edge tester revocation projection';
  END IF;
  EXECUTE pg_catalog.replace(definition, tester_filter, tester_filter
    || ' AND (e.mode = ''test'' OR NOT tester.revoked_by_standing_membership)');
END;
$migration$;
