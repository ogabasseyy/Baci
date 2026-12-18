BEGIN;

CREATE TABLE private.quiz_edge_manifest_launch_approvals (
  event_id uuid PRIMARY KEY REFERENCES public.quiz_events(id) ON DELETE CASCADE,
  decision_ref text NOT NULL CHECK (pg_catalog.char_length(pg_catalog.btrim(decision_ref)) BETWEEN 1 AND 256),
  approved_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
ALTER TABLE private.quiz_edge_manifest_launch_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.quiz_edge_manifest_launch_approvals
  FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE private.quiz_edge_manifest_launch_approvals IS
  'Database-owner approvals for the retention and deletion obligations of a specific v2 manifest quiz event.';

CREATE OR REPLACE FUNCTION private.guard_quiz_edge_manifest_v3()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m private.quiz_edge_event_manifests;
BEGIN
  SELECT * INTO m FROM private.quiz_edge_event_manifests WHERE event_id = NEW.id;
  IF NEW.admission_settlement_version <> coalesce(m.admission_settlement_version, 'v1_pg_admissions')
    OR (m.event_id IS NOT NULL AND NEW.backend_mode = 'edge_rooms'
      AND NEW.expected_room_count IS DISTINCT FROM pg_catalog.cardinality(m.expected_room_ids))
    OR (m.admission_settlement_version = 'v2_edge_manifest' AND NEW.status <> 'draft'
      AND (NEW.backend_mode <> 'edge_rooms' OR NEW.mode <> 'live')) THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE = 'QZ060';
  END IF;

  -- v3 preparation sets the pin inside the same transaction as the draft update.
  -- Recheck approval when a pinned draft launches, including direct RPC callers.
  IF NEW.admission_settlement_version = 'v2_edge_manifest'
    AND (
      TG_OP = 'INSERT'
      OR NEW.admission_settlement_version IS DISTINCT FROM OLD.admission_settlement_version
      OR (OLD.status = 'draft' AND NEW.status IN ('scheduled', 'active'))
    ) THEN
    PERFORM 1 FROM private.quiz_edge_manifest_launch_approvals approval
    WHERE approval.event_id = NEW.id
    FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'quiz_edge_manifest_launch_approval_required' USING ERRCODE = 'QZ074';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_quiz_edge_manifest_v3()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
