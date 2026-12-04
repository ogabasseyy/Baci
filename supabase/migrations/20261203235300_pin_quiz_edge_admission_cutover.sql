BEGIN;

-- Archive retention approval and edge admission cutover are separate decisions.
-- Existing and archive-only events retain the authenticated Postgres ledger.
ALTER TABLE private.quiz_edge_manifest_launch_approvals
  ADD COLUMN edge_admission_entrant_cap integer CHECK (edge_admission_entrant_cap > 0);
ALTER TABLE public.quiz_events
  ADD COLUMN edge_admission_enabled boolean NOT NULL DEFAULT false;
GRANT SELECT (edge_admission_enabled) ON public.quiz_events TO authenticated;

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
      IF NEW.edge_admission_enabled THEN
        NEW.settings := pg_catalog.jsonb_set(
          coalesce(NEW.settings, '{}'::jsonb), '{max_entrants}', pg_catalog.to_jsonb(entrant_cap)
        );
      END IF;
    ELSIF (entrant_cap IS NOT NULL) IS DISTINCT FROM OLD.edge_admission_enabled
      OR (OLD.edge_admission_enabled AND (OLD.settings->'max_entrants') IS DISTINCT FROM pg_catalog.to_jsonb(entrant_cap)) THEN
      -- A draft must be reset and prepared again to change its frozen lane.
      RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE = 'QZ060';
    ELSE
      NEW.edge_admission_enabled := OLD.edge_admission_enabled;
    END IF;
  ELSE
    NEW.edge_admission_enabled := OLD.edge_admission_enabled;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.edge_admission_enabled AND NEW.edge_admission_enabled
    AND (NEW.settings->'max_entrants') IS DISTINCT FROM (OLD.settings->'max_entrants') THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE = 'QZ060';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER guard_quiz_edge_manifest_v3 ON public.quiz_events;
CREATE TRIGGER guard_quiz_edge_manifest_v3 BEFORE INSERT OR UPDATE OF
  admission_settlement_version, backend_mode, expected_room_count, status, mode,
  edge_admission_enabled, settings ON public.quiz_events
  FOR EACH ROW EXECUTE FUNCTION private.guard_quiz_edge_manifest_v3();

CREATE OR REPLACE FUNCTION private.guard_quiz_edge_admission_ledger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.quiz_events AS event
    WHERE event.id = NEW.event_id AND event.edge_admission_enabled
  ) THEN
    RAISE EXCEPTION 'quiz_edge_check_in_required' USING ERRCODE = 'QZ062';
  END IF;
  RETURN NEW;
END;
$$;

-- Preserve the existing provision and pass APIs; expose the durable lane only
-- after the origin's preparation transaction sets it.
DO $migration$
DECLARE
  prepare_definition text := pg_catalog.pg_get_functiondef(
    'public.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)'::regprocedure);
  prepare_anchor text := $anchor$'deviceCap',1,'maxEntrants',max_entrants));$anchor$;
  pass_definition text := pg_catalog.pg_get_functiondef('public.get_quiz_edge_pass_subject_v1(uuid)'::regprocedure);
  pass_anchor text := $anchor$WHERE event_id=p_event_id AND admission_settlement_version='v2_edge_manifest'$anchor$;
  listing_definition text := pg_catalog.pg_get_functiondef('public.list_quiz_events_v2(uuid,integer,integer)'::regprocedure);
  recovery_definition text := pg_catalog.pg_get_functiondef('public.get_quiz_manifest_result_recovery_scope_v2(uuid)'::regprocedure);
  recovery_anchor text := $anchor$admission.event_id IS NULL OR ($anchor$;
  listing_anchor text := $anchor$'backendMode', visible.backend_mode,$anchor$;
BEGIN
  IF pg_catalog.strpos(prepare_definition, prepare_anchor) = 0
    OR pg_catalog.strpos(pass_definition, pass_anchor) = 0
    OR pg_catalog.strpos(listing_definition, listing_anchor) = 0
    OR pg_catalog.strpos(recovery_definition, recovery_anchor) = 0 THEN
    RAISE EXCEPTION 'unexpected quiz edge admission projection';
  END IF;
  EXECUTE pg_catalog.replace(prepare_definition, prepare_anchor,
    $replacement$'deviceCap',1,'maxEntrants',max_entrants) ||
      CASE WHEN EXISTS (SELECT 1 FROM public.quiz_events e WHERE e.id=p_event_id AND e.edge_admission_enabled)
        THEN pg_catalog.jsonb_build_object('edgeAdmissionEnabled',true)
        ELSE '{}'::jsonb END);$replacement$);
  EXECUTE pg_catalog.replace(pass_definition, pass_anchor, pass_anchor ||
    $addition$ AND EXISTS (SELECT 1 FROM public.quiz_events e WHERE e.id=p_event_id AND e.edge_admission_enabled)$addition$);
  EXECUTE pg_catalog.replace(recovery_definition, recovery_anchor,
    $replacement$(event.edge_admission_enabled AND admission.event_id IS NULL) OR ($replacement$);
  EXECUTE pg_catalog.replace(listing_definition, listing_anchor, listing_anchor ||
    $addition$ 'edgeAdmissionEnabled', visible.edge_admission_enabled,$addition$);
END;
$migration$;

COMMIT;
