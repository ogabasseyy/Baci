BEGIN;

-- The pilot cap belongs to the prepared edge lane. Draft rollback must
-- preserve the merchant's independently configured Postgres admission cap.
ALTER TABLE public.quiz_events
  ADD COLUMN edge_admission_entrant_cap integer
    CHECK (edge_admission_entrant_cap > 0);

-- These two cutover migrations ship together while live opt-ins are disabled.
-- An existing enabled event would have no recoverable pre-cutover settings.
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quiz_events WHERE edge_admission_enabled) THEN
    RAISE EXCEPTION 'edge admission opt-ins must be disabled before cap isolation';
  END IF;
END;
$migration$;

ALTER TABLE public.quiz_events
  ADD CONSTRAINT quiz_edge_admission_cap_matches_lane CHECK (
    edge_admission_enabled = (edge_admission_entrant_cap IS NOT NULL)
  );

CREATE OR REPLACE FUNCTION private.guard_quiz_edge_manifest_v3()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m private.quiz_edge_event_manifests;
  entrant_cap integer;
BEGIN
  SELECT * INTO m FROM private.quiz_edge_event_manifests WHERE event_id = NEW.id;
  IF NEW.admission_settlement_version <> coalesce(m.admission_settlement_version, 'v1_pg_admissions')
    OR (m.event_id IS NOT NULL AND NEW.backend_mode = 'edge_rooms'
      AND NEW.expected_room_count IS DISTINCT FROM pg_catalog.cardinality(m.expected_room_ids))
    OR (m.admission_settlement_version = 'v2_edge_manifest' AND NEW.status <> 'draft'
      AND (NEW.backend_mode <> 'edge_rooms' OR NEW.mode <> 'live')) THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE = 'QZ060';
  END IF;

  IF TG_OP = 'INSERT' OR NEW.admission_settlement_version = 'v1_pg_admissions' THEN
    NEW.edge_admission_enabled := false;
    NEW.edge_admission_entrant_cap := NULL;
  ELSIF NEW.admission_settlement_version IS DISTINCT FROM OLD.admission_settlement_version
    OR (OLD.status = 'draft' AND NEW.status IN ('scheduled', 'active')) THEN
    SELECT approval.edge_admission_entrant_cap INTO entrant_cap
    FROM private.quiz_edge_manifest_launch_approvals approval
    WHERE approval.event_id = NEW.id FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'quiz_edge_manifest_launch_approval_required' USING ERRCODE = 'QZ074';
    END IF;

    IF NEW.admission_settlement_version IS DISTINCT FROM OLD.admission_settlement_version THEN
      NEW.edge_admission_enabled := entrant_cap IS NOT NULL;
      NEW.edge_admission_entrant_cap := entrant_cap;
    ELSIF entrant_cap IS DISTINCT FROM OLD.edge_admission_entrant_cap THEN
      -- A draft must be reset and prepared again to change its frozen lane.
      RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE = 'QZ060';
    ELSE
      NEW.edge_admission_enabled := OLD.edge_admission_enabled;
      NEW.edge_admission_entrant_cap := OLD.edge_admission_entrant_cap;
    END IF;
  ELSE
    NEW.edge_admission_enabled := OLD.edge_admission_enabled;
    NEW.edge_admission_entrant_cap := OLD.edge_admission_entrant_cap;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER guard_quiz_edge_manifest_v3 ON public.quiz_events;
CREATE TRIGGER guard_quiz_edge_manifest_v3 BEFORE INSERT OR UPDATE OF
  admission_settlement_version, backend_mode, expected_room_count, status, mode,
  edge_admission_enabled, edge_admission_entrant_cap ON public.quiz_events
  FOR EACH ROW EXECUTE FUNCTION private.guard_quiz_edge_manifest_v3();

CREATE OR REPLACE FUNCTION public.prepare_quiz_edge_rooms_v3(
  p_event_id uuid,p_merchant_id uuid,p_expected_room_count integer DEFAULT 4,
  p_starts_at timestamptz DEFAULT NULL,p_ends_at timestamptz DEFAULT NULL,p_target_status text DEFAULT NULL,
  p_rules_version text DEFAULT NULL,p_question_count integer DEFAULT NULL,p_time_per_question_seconds integer DEFAULT NULL,
  p_max_attempts integer DEFAULT NULL,p_mode text DEFAULT NULL,p_admission_settlement_version text DEFAULT 'v1_pg_admissions'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE payload jsonb; rooms text[]; m private.quiz_edge_event_manifests; legacy_cap text; edge_cap integer; max_entrants integer;
BEGIN
  -- The underlying RPC authenticates merchant staff and locks the draft through commit.
  payload := public.prepare_quiz_edge_rooms_v2(p_event_id,p_merchant_id,p_expected_room_count,p_starts_at,
    p_ends_at,p_target_status,p_rules_version,p_question_count,p_time_per_question_seconds,p_max_attempts,p_mode);
  IF p_admission_settlement_version='v2_edge_manifest' AND payload#>>'{config,mode}' IS DISTINCT FROM 'live' THEN
    RAISE EXCEPTION 'invited test events require Postgres admissions' USING ERRCODE='22023';
  END IF;
  SELECT ARRAY(SELECT jsonb_array_elements_text(payload->'roomIds')) INTO rooms;
  INSERT INTO private.quiz_edge_event_manifests VALUES(p_event_id,p_admission_settlement_version,rooms)
    ON CONFLICT (event_id) DO NOTHING;
  SELECT * INTO STRICT m FROM private.quiz_edge_event_manifests WHERE event_id=p_event_id;
  IF m.admission_settlement_version IS DISTINCT FROM p_admission_settlement_version OR m.expected_room_ids <> rooms THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;
  UPDATE public.quiz_events SET admission_settlement_version=m.admission_settlement_version
    WHERE id=p_event_id
    RETURNING settings->>'max_entrants', edge_admission_entrant_cap INTO legacy_cap, edge_cap;
  -- Preserve the exact historical worker config (and frozen config fingerprint) for v1.
  IF m.admission_settlement_version='v1_pg_admissions' THEN RETURN payload; END IF;
  IF NOT EXISTS (SELECT 1 FROM private.quiz_edge_archive_signing_keys WHERE id) THEN
    RAISE EXCEPTION 'quiz archive signing key unavailable' USING ERRCODE='55000';
  END IF;
  IF edge_cap IS NOT NULL THEN
    max_entrants := edge_cap;
  ELSIF legacy_cap ~ '^[0-9]+$' AND legacy_cap::numeric BETWEEN 1 AND 2147483647 THEN
    max_entrants := legacy_cap::integer;
  END IF;
  RETURN jsonb_set(payload,'{config}',(payload->'config') || jsonb_build_object(
    'admissionSettlementVersion',m.admission_settlement_version,'expectedRoomIds',m.expected_room_ids,
    'deviceCap',1,'maxEntrants',max_entrants) ||
    CASE WHEN edge_cap IS NOT NULL THEN jsonb_build_object('edgeAdmissionEnabled',true) ELSE '{}'::jsonb END);
END;
$$;

COMMIT;
