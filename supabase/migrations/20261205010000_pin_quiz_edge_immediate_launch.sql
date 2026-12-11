BEGIN;

ALTER TABLE private.quiz_edge_event_manifests
  ADD COLUMN immediate_launch_token uuid,
  ADD COLUMN immediate_starts_at timestamptz,
  ADD COLUMN immediate_ends_at timestamptz,
  ADD COLUMN immediate_payload_sha256 bytea,
  ADD COLUMN immediate_runtime_config jsonb,
  ADD CONSTRAINT quiz_edge_immediate_launch_pin_complete CHECK (
    num_nonnulls(immediate_launch_token, immediate_starts_at, immediate_ends_at, immediate_payload_sha256, immediate_runtime_config) = 0
    OR (num_nonnulls(immediate_launch_token, immediate_starts_at, immediate_ends_at, immediate_payload_sha256, immediate_runtime_config) = 5
      AND immediate_ends_at > immediate_starts_at AND octet_length(immediate_payload_sha256) = 32)
  );

-- Keep one authenticated preparation implementation for both public launch modes.
ALTER FUNCTION public.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)
  SET SCHEMA private;
REVOKE ALL ON FUNCTION private.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.prepare_quiz_edge_rooms_v3(
  p_event_id uuid,p_merchant_id uuid,p_expected_room_count integer DEFAULT 4,
  p_starts_at timestamptz DEFAULT NULL,p_ends_at timestamptz DEFAULT NULL,p_target_status text DEFAULT NULL,
  p_rules_version text DEFAULT NULL,p_question_count integer DEFAULT NULL,p_time_per_question_seconds integer DEFAULT NULL,
  p_max_attempts integer DEFAULT NULL,p_mode text DEFAULT NULL,p_admission_settlement_version text DEFAULT 'v1_pg_admissions'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE payload jsonb;
BEGIN
  -- Legacy preparation authenticates and takes the draft lock. A conflict
  -- below rolls back all changes made by that preparation in this transaction.
  payload := private.prepare_quiz_edge_rooms_v3(p_event_id,p_merchant_id,p_expected_room_count,p_starts_at,
    p_ends_at,p_target_status,p_rules_version,p_question_count,p_time_per_question_seconds,
    p_max_attempts,p_mode,p_admission_settlement_version);
  IF EXISTS (SELECT 1 FROM private.quiz_edge_event_manifests
      WHERE event_id=p_event_id AND immediate_launch_token IS NOT NULL) THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;
  RETURN payload;
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)
  TO authenticated;

CREATE FUNCTION public.prepare_quiz_edge_immediate_launch_v3(
  p_event_id uuid,p_merchant_id uuid,p_duration_seconds integer,
  p_expected_room_count integer DEFAULT 4,p_rules_version text DEFAULT NULL,
  p_question_count integer DEFAULT NULL,p_time_per_question_seconds integer DEFAULT NULL,
  p_max_attempts integer DEFAULT NULL,p_mode text DEFAULT NULL,
  p_admission_settlement_version text DEFAULT 'v1_pg_admissions',p_allow_edge_admission boolean DEFAULT false,
  p_expected_launch_token uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid := auth.uid();
  event public.quiz_events;
  manifest private.quiz_edge_event_manifests;
  starts timestamptz;
  ends timestamptz;
  token uuid;
  payload jsonb;
  payload_digest bytea;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE='28000'; END IF;
  IF p_event_id IS NULL OR p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'quiz_event_not_found' USING ERRCODE='QZ003';
  END IF;
  IF NOT public.check_staff_permission(actor,p_merchant_id,'marketing','edit') THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE='42501';
  END IF;
  IF p_duration_seconds IS NULL OR p_duration_seconds <= 0 THEN
    RAISE EXCEPTION 'quiz_edge_config_invalid' USING ERRCODE='22023';
  END IF;

  SELECT * INTO event FROM public.quiz_events
    WHERE id=p_event_id AND merchant_id=p_merchant_id FOR UPDATE;
  IF NOT FOUND OR event.contract_version NOT IN (1,2) THEN
    RAISE EXCEPTION 'quiz_event_not_found' USING ERRCODE='QZ003';
  END IF;
  IF event.status <> 'draft' THEN
    RAISE EXCEPTION 'quiz_event_not_provisionable' USING ERRCODE='QZ061';
  END IF;
  SELECT * INTO manifest FROM private.quiz_edge_event_manifests WHERE event_id=p_event_id;
  token := manifest.immediate_launch_token;
  IF p_expected_launch_token IS NOT NULL AND p_expected_launch_token IS DISTINCT FROM token THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;

  IF token IS NULL THEN
    -- A historical preparation may already have frozen this event in the
    -- Worker, and PostgreSQL cannot infer the original config from its draft.
    IF manifest.event_id IS NOT NULL OR event.backend_mode='edge_rooms' THEN
      RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
    END IF;
    token := gen_random_uuid();
    starts := date_trunc('milliseconds',clock_timestamp());
    ends := starts + make_interval(secs => p_duration_seconds);
  ELSE
    starts := manifest.immediate_starts_at;
    ends := manifest.immediate_ends_at;
    IF ends <= clock_timestamp() THEN
      RAISE EXCEPTION 'quiz_edge_immediate_launch_expired' USING ERRCODE='QZ076';
    END IF;
    IF ends - starts <> make_interval(secs => p_duration_seconds) THEN
      RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
    END IF;
  END IF;

  payload := private.prepare_quiz_edge_rooms_v3(p_event_id,p_merchant_id,p_expected_room_count,starts,ends,
    'active',p_rules_version,p_question_count,p_time_per_question_seconds,p_max_attempts,p_mode,
    p_admission_settlement_version);
  IF payload#>'{config,edgeAdmissionEnabled}' = 'true'::jsonb
    AND p_allow_edge_admission IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'quiz_edge_admission_paused' USING ERRCODE='QZ077';
  END IF;
  payload_digest := extensions.digest(payload::text,'sha256');
  IF manifest.immediate_launch_token IS NULL THEN
    UPDATE private.quiz_edge_event_manifests
      SET immediate_launch_token=token,immediate_starts_at=starts,immediate_ends_at=ends,
        immediate_payload_sha256=payload_digest,
        immediate_runtime_config=jsonb_build_array(
          payload#>'{config,mode}',payload#>'{config,rulesVersion}',payload#>'{config,questionCount}',
          payload#>'{config,timePerQuestionSeconds}',payload#>'{config,maxAttempts}')
      WHERE event_id=p_event_id;
  ELSIF manifest.immediate_payload_sha256 IS DISTINCT FROM payload_digest THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;
  RETURN payload || jsonb_build_object('immediateLaunchToken',token);
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_quiz_edge_immediate_launch_v3(uuid,uuid,integer,integer,text,integer,integer,integer,text,text,boolean,uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_quiz_edge_immediate_launch_v3(uuid,uuid,integer,integer,text,integer,integer,integer,text,text,boolean,uuid)
  TO authenticated;

CREATE FUNCTION private.guard_quiz_edge_immediate_launch_timing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE manifest private.quiz_edge_event_manifests;
BEGIN
  SELECT * INTO manifest FROM private.quiz_edge_event_manifests WHERE event_id=NEW.id;
  IF manifest.immediate_launch_token IS NULL THEN RETURN NEW; END IF;
  IF manifest.immediate_ends_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'quiz_edge_immediate_launch_expired' USING ERRCODE='QZ076';
  END IF;
  IF NEW.backend_mode <> 'edge_rooms' OR NEW.status <> 'active'
    OR NEW.starts_at IS DISTINCT FROM manifest.immediate_starts_at
    OR NEW.ends_at IS DISTINCT FROM manifest.immediate_ends_at
    OR jsonb_build_array(NEW.mode,NEW.rules_version,NEW.question_count,
      NEW.time_per_question_seconds,NEW.max_attempts) IS DISTINCT FROM manifest.immediate_runtime_config
    THEN RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_quiz_edge_immediate_launch_timing() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_quiz_edge_immediate_launch_timing BEFORE UPDATE OF status ON public.quiz_events
  FOR EACH ROW WHEN (OLD.status='draft' AND NEW.status IN ('scheduled','active'))
  EXECUTE FUNCTION private.guard_quiz_edge_immediate_launch_timing();

-- An unscoped compensation may be late and cannot tell whether the Worker
-- has committed the pin. Preserve an immediate pin if such a retry arrives.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.reset_quiz_edge_rooms_draft_v2(uuid,uuid)'::regprocedure);
  anchor text := '  DELETE FROM private.quiz_edge_event_manifests';
BEGIN
  IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'unexpected quiz draft reset definition'; END IF;
  EXECUTE replace(definition,anchor,$guard$
  IF EXISTS (SELECT 1 FROM private.quiz_edge_event_manifests
      WHERE event_id=p_event_id AND immediate_launch_token IS NOT NULL) THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;
$guard$ || anchor);
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
