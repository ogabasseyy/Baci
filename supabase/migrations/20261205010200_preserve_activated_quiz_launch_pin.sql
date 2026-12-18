BEGIN;

CREATE OR REPLACE FUNCTION private.guard_quiz_edge_immediate_launch_timing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  manifest private.quiz_edge_event_manifests;
  launching boolean := OLD.status='draft' AND NEW.status IN ('scheduled','active');
BEGIN
  SELECT * INTO manifest FROM private.quiz_edge_event_manifests WHERE event_id=OLD.id;
  IF manifest.immediate_launch_token IS NULL THEN RETURN NEW; END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
    OR (OLD.status <> 'draft' AND NEW.status IN ('draft','scheduled')) THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;
  IF launching AND manifest.immediate_ends_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'quiz_edge_immediate_launch_expired' USING ERRCODE='QZ076';
  END IF;

  -- A prepared draft can retain its authoring values until the exact
  -- activation update. It cannot change pinned inputs in a prior update.
  IF (OLD.status='draft' AND NOT launching)
    OR NEW.backend_mode <> 'edge_rooms'
    OR (launching AND NEW.status <> 'active')
    OR NEW.starts_at IS DISTINCT FROM manifest.immediate_starts_at
    OR NEW.ends_at IS DISTINCT FROM manifest.immediate_ends_at
    OR NEW.contract_version IS DISTINCT FROM 2
    OR NEW.expected_room_count IS DISTINCT FROM cardinality(manifest.expected_room_ids)
    OR NEW.live_window_seconds IS DISTINCT FROM
      EXTRACT(EPOCH FROM manifest.immediate_ends_at - manifest.immediate_starts_at)::integer
    OR NEW.maximum_play_seconds IS DISTINCT FROM NEW.question_count * NEW.time_per_question_seconds
    OR jsonb_build_array(NEW.mode,NEW.rules_version,NEW.question_count,
      NEW.time_per_question_seconds,NEW.max_attempts) IS DISTINCT FROM manifest.immediate_runtime_config
  THEN RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER guard_quiz_edge_immediate_launch_timing ON public.quiz_events;
CREATE TRIGGER guard_quiz_edge_immediate_launch_timing
  BEFORE UPDATE OF id,merchant_id,status,backend_mode,starts_at,ends_at,contract_version,
    expected_room_count,live_window_seconds,maximum_play_seconds,mode,rules_version,
    question_count,time_per_question_seconds,max_attempts ON public.quiz_events
  FOR EACH ROW WHEN (
    (OLD.status='draft' AND NEW.status IN ('scheduled','active'))
    OR (OLD.status <> 'draft' AND NEW.status IN ('draft','scheduled') AND OLD.status IS DISTINCT FROM NEW.status)
    OR ROW(OLD.id,OLD.merchant_id,OLD.backend_mode,OLD.starts_at,OLD.ends_at,OLD.contract_version,
      OLD.expected_room_count,OLD.live_window_seconds,OLD.maximum_play_seconds,OLD.mode,OLD.rules_version,
      OLD.question_count,OLD.time_per_question_seconds,OLD.max_attempts)
    IS DISTINCT FROM ROW(NEW.id,NEW.merchant_id,NEW.backend_mode,NEW.starts_at,NEW.ends_at,NEW.contract_version,
      NEW.expected_room_count,NEW.live_window_seconds,NEW.maximum_play_seconds,NEW.mode,NEW.rules_version,
      NEW.question_count,NEW.time_per_question_seconds,NEW.max_attempts)
  ) EXECUTE FUNCTION private.guard_quiz_edge_immediate_launch_timing();

COMMIT;
