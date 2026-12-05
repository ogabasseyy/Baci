BEGIN;

-- The immediate preparation transaction freezes the Worker's scoring payload.
-- Serialize scoring edits with preparation (and final activation) on the same
-- event rows. Both endpoints of a move must be checked.
CREATE FUNCTION private.guard_quiz_edge_immediate_question_pin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  old_parent uuid;
  new_parent uuid;
  event_ids uuid[];
BEGIN
  IF TG_TABLE_NAME = 'quiz_question_slots' THEN
    IF TG_OP <> 'INSERT' THEN old_parent := OLD.event_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_parent := NEW.event_id; END IF;
    IF TG_OP = 'UPDATE'
      AND ROW(OLD.id,OLD.event_id,OLD.slot_index,OLD.active)
        IS NOT DISTINCT FROM ROW(NEW.id,NEW.event_id,NEW.slot_index,NEW.active)
    THEN RETURN NEW; END IF;
    event_ids := ARRAY[old_parent,new_parent];
  ELSE
    IF TG_OP <> 'INSERT' THEN old_parent := OLD.slot_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_parent := NEW.slot_id; END IF;
    IF TG_OP = 'UPDATE'
      AND ROW(OLD.id,OLD.slot_id,OLD.prompt,OLD.options,OLD.answer_key_hash,OLD.active)
        IS NOT DISTINCT FROM ROW(NEW.id,NEW.slot_id,NEW.prompt,NEW.options,NEW.answer_key_hash,NEW.active)
    THEN RETURN NEW; END IF;
    -- Keep the slot membership stable until its parent event lock is held.
    SELECT ARRAY(
      SELECT s.event_id FROM public.quiz_question_slots s
      WHERE s.id IN (old_parent,new_parent) ORDER BY s.id FOR SHARE
    ) INTO event_ids;
  END IF;

  PERFORM 1 FROM public.quiz_events e
    WHERE e.id=ANY(event_ids) ORDER BY e.id FOR UPDATE;

  -- Read the pin after the lock so a concurrently committed preparation
  -- is visible even when this mutation began before the pin was recorded.
  IF EXISTS (
    SELECT 1 FROM private.quiz_edge_event_manifests m
    WHERE m.event_id=ANY(event_ids) AND m.immediate_launch_token IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_quiz_edge_immediate_question_pin() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER guard_quiz_edge_immediate_question_slots
  BEFORE INSERT OR DELETE OR UPDATE OF id,event_id,slot_index,active ON public.quiz_question_slots
  FOR EACH ROW EXECUTE FUNCTION private.guard_quiz_edge_immediate_question_pin();

CREATE TRIGGER guard_quiz_edge_immediate_question_variants
  BEFORE INSERT OR DELETE OR UPDATE OF id,slot_id,prompt,options,answer_key_hash,active ON public.quiz_question_variants
  FOR EACH ROW EXECUTE FUNCTION private.guard_quiz_edge_immediate_question_pin();

COMMIT;
