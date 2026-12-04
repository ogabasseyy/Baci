BEGIN;

-- Archive-only attempts have no canonical row. Persist only operator decisions.
CREATE TABLE private.quiz_manifest_attempt_moderation (
  event_id uuid NOT NULL REFERENCES public.quiz_events(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  publication_version text NOT NULL CHECK (publication_version ~ '^[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 200),
  moderated_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  moderated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id, attempt_id)
);
CREATE INDEX idx_quiz_manifest_attempt_moderation_actor
  ON private.quiz_manifest_attempt_moderation(moderated_by);
ALTER TABLE private.quiz_manifest_attempt_moderation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_manifest_attempt_moderation
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE FUNCTION private.block_quiz_manifest_attempt_v3(
  p_event_id uuid, p_publication_version text, p_attempt_id uuid,
  p_actor_id uuid, p_reason text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior private.quiz_manifest_attempt_moderation;
  reason_text text := btrim(p_reason);
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR p_actor_id IS NULL
    OR private.has_platform_admin_permission_v1(p_actor_id, 'operations.manage') IS DISTINCT FROM true THEN
    RAISE insufficient_privilege;
  END IF;
  IF p_event_id IS NULL OR p_attempt_id IS NULL OR p_publication_version IS NULL
    OR p_publication_version !~ '^[0-9a-f]{64}$'
    OR reason_text IS NULL OR length(reason_text) NOT BETWEEN 3 AND 200 THEN
    RAISE invalid_parameter_value;
  END IF;

  -- Share the event lock with candidate settlement, activation and final cutoff.
  PERFORM 1 FROM public.quiz_events e
    JOIN private.quiz_edge_exclusion_snapshots pin ON pin.event_id = e.id
    WHERE e.id = p_event_id AND e.backend_mode = 'edge_rooms' AND e.mode = 'live'
      AND e.admission_settlement_version = 'v2_edge_manifest'
      AND pin.publication_version = p_publication_version
    FOR UPDATE OF e;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no matching archive moderation publication version' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO prior FROM private.quiz_manifest_attempt_moderation
    WHERE event_id = p_event_id AND attempt_id = p_attempt_id;
  IF FOUND THEN
    IF prior.publication_version IS DISTINCT FROM p_publication_version
      OR prior.moderated_by IS DISTINCT FROM p_actor_id
      OR prior.reason IS DISTINCT FROM reason_text THEN
      RAISE EXCEPTION 'conflicting archive moderation retry' USING ERRCODE = '22023';
    END IF;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM public.quiz_events WHERE id = p_event_id AND status NOT IN ('active', 'completed'))
    OR EXISTS (SELECT 1 FROM private.quiz_archive_activation_privacy
      WHERE event_id = p_event_id AND sealed_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM private.quiz_edge_award_receipts receipt
      WHERE receipt.event_id = p_event_id AND receipt.activated_at IS NOT NULL
        AND (receipt.outcome -> 'awardAttemptIds') ? p_attempt_id::text) THEN
    RAISE EXCEPTION 'archive moderation cutoff reached' USING ERRCODE = '55000';
  END IF;

  INSERT INTO private.quiz_manifest_attempt_moderation
    (event_id, attempt_id, publication_version, reason, moderated_by)
  VALUES (p_event_id, p_attempt_id, p_publication_version, reason_text, p_actor_id);
END;
$$;
REVOKE ALL ON FUNCTION private.block_quiz_manifest_attempt_v3(uuid,text,uuid,uuid,text)
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;
GRANT EXECUTE ON FUNCTION private.block_quiz_manifest_attempt_v3(uuid,text,uuid,uuid,text)
  TO service_role;

CREATE VIEW private.quiz_edge_pinned_manifest_moderation_v3
WITH (security_invoker = true) AS
  SELECT moderation.event_id, moderation.attempt_id
  FROM private.quiz_manifest_attempt_moderation moderation
  JOIN private.quiz_edge_exclusion_snapshots pin
    ON pin.event_id = moderation.event_id
    AND pin.publication_version = moderation.publication_version;
REVOKE ALL ON private.quiz_edge_pinned_manifest_moderation_v3
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

ALTER FUNCTION private.quiz_edge_exclusion_subjects_v3(uuid,uuid)
  RENAME TO quiz_edge_canonical_exclusion_subjects_v3;
CREATE FUNCTION private.quiz_edge_exclusion_subjects_v3(p_event_id uuid, p_merchant_id uuid)
RETURNS TABLE (kind text, subject uuid) LANGUAGE sql STABLE AS $$
  SELECT kind, subject FROM private.quiz_edge_canonical_exclusion_subjects_v3(p_event_id, p_merchant_id)
  UNION ALL
  SELECT 'blockedAttempt', attempt_id FROM private.quiz_edge_pinned_manifest_moderation_v3
  WHERE event_id = p_event_id;
$$;
REVOKE ALL ON FUNCTION private.quiz_edge_exclusion_subjects_v3(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

ALTER FUNCTION private.quiz_archive_activation_privacy_subjects_v3(uuid,uuid)
  RENAME TO quiz_archive_canonical_privacy_subjects_v3;
CREATE FUNCTION private.quiz_archive_activation_privacy_subjects_v3(p_event_id uuid, p_merchant_id uuid)
RETURNS TABLE (kind text, subject uuid) LANGUAGE sql STABLE AS $$
  SELECT kind, subject FROM private.quiz_archive_canonical_privacy_subjects_v3(p_event_id, p_merchant_id)
  UNION ALL
  SELECT 'blockedAttempt', attempt_id FROM private.quiz_edge_pinned_manifest_moderation_v3
  WHERE event_id = p_event_id;
$$;
REVOKE ALL ON FUNCTION private.quiz_archive_activation_privacy_subjects_v3(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('private.quiz_edge_prize_exclusions_v3(uuid,jsonb)'::regprocedure);
  anchor text := $old$AND f.severity='block');$old$;
  exclusion text := $new$AND f.severity='block')
  OR EXISTS (SELECT 1 FROM private.quiz_edge_pinned_manifest_moderation_v3 moderation
    WHERE moderation.event_id = p_event_id AND moderation.attempt_id = candidate."attemptId");$new$;
BEGIN
  IF strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'unexpected archive prize exclusions definition';
  END IF;
  EXECUTE replace(definition, anchor, exclusion);
END;
$migration$;

COMMIT;
