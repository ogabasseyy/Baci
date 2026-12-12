BEGIN;

CREATE TABLE private.quiz_edge_event_manifests (
  event_id uuid PRIMARY KEY REFERENCES public.quiz_events(id) ON DELETE CASCADE,
  admission_settlement_version text NOT NULL CHECK (admission_settlement_version IN ('v1_pg_admissions','v2_edge_manifest')),
  expected_room_ids text[] NOT NULL CHECK (cardinality(expected_room_ids) BETWEEN 1 AND 256)
);
ALTER TABLE private.quiz_edge_event_manifests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_edge_event_manifests FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.quiz_events ADD COLUMN admission_settlement_version text NOT NULL DEFAULT 'v1_pg_admissions'
  CHECK (admission_settlement_version IN ('v1_pg_admissions','v2_edge_manifest'));

GRANT SELECT(admission_settlement_version,backend_mode,expected_room_count) ON public.quiz_events TO authenticated;

CREATE FUNCTION private.guard_quiz_edge_manifest_v3() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE m private.quiz_edge_event_manifests;
BEGIN
  SELECT * INTO m FROM private.quiz_edge_event_manifests WHERE event_id=NEW.id;
  IF NEW.admission_settlement_version <> coalesce(m.admission_settlement_version,'v1_pg_admissions')
    OR (m.event_id IS NOT NULL AND NEW.backend_mode='edge_rooms'
      AND NEW.expected_room_count IS DISTINCT FROM cardinality(m.expected_room_ids))
    OR (m.admission_settlement_version='v2_edge_manifest' AND NEW.status <> 'draft'
      AND (NEW.backend_mode <> 'edge_rooms' OR NEW.mode<>'live')) THEN
    RAISE EXCEPTION 'quiz_edge_manifest_locked' USING ERRCODE='QZ060';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_quiz_edge_manifest_v3 BEFORE INSERT OR UPDATE OF
  admission_settlement_version,backend_mode,expected_room_count,status,mode ON public.quiz_events
  FOR EACH ROW EXECUTE FUNCTION private.guard_quiz_edge_manifest_v3();

CREATE FUNCTION public.prepare_quiz_edge_rooms_v3(
  p_event_id uuid,p_merchant_id uuid,p_expected_room_count integer DEFAULT 4,
  p_starts_at timestamptz DEFAULT NULL,p_ends_at timestamptz DEFAULT NULL,p_target_status text DEFAULT NULL,
  p_rules_version text DEFAULT NULL,p_question_count integer DEFAULT NULL,p_time_per_question_seconds integer DEFAULT NULL,
  p_max_attempts integer DEFAULT NULL,p_mode text DEFAULT NULL,p_admission_settlement_version text DEFAULT 'v1_pg_admissions'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE payload jsonb; rooms text[]; m private.quiz_edge_event_manifests; cap text; max_entrants integer;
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
    WHERE id=p_event_id RETURNING settings->>'max_entrants' INTO cap;
  -- Preserve the exact historical worker config (and frozen config fingerprint) for v1.
  IF m.admission_settlement_version='v1_pg_admissions' THEN RETURN payload; END IF;
  IF NOT EXISTS (SELECT 1 FROM private.quiz_edge_archive_signing_keys WHERE id) THEN
    RAISE EXCEPTION 'quiz archive signing key unavailable' USING ERRCODE='55000';
  END IF;
  IF cap ~ '^[0-9]+$' AND cap::numeric BETWEEN 1 AND 2147483647 THEN max_entrants:=cap::integer; END IF;
  RETURN jsonb_set(payload,'{config}',(payload->'config') || jsonb_build_object(
    'admissionSettlementVersion',m.admission_settlement_version,'expectedRoomIds',m.expected_room_ids,
    'deviceCap',1,'maxEntrants',max_entrants));
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)
  TO authenticated;

-- For manifest events the existing database batch materializer must never discover rooms from admissions.
DO $migration$
DECLARE definition text:=pg_get_functiondef('public.reconcile_due_edge_quiz_events_v2()'::regprocedure);
  anchor text:='AND event.backend_mode = ''edge_rooms''';
BEGIN
  IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'unexpected legacy quiz reconciler'; END IF;
  EXECUTE replace(definition,anchor,anchor||' AND event.admission_settlement_version = ''v1_pg_admissions''');
END;
$migration$;
-- Publication guards accept readiness only in the transaction that committed the manifest settlement.
ALTER FUNCTION private.quiz_edge_reconciliation_snapshot_v2(uuid) RENAME TO quiz_edge_legacy_reconciliation_snapshot_v2;
CREATE FUNCTION private.quiz_edge_reconciliation_snapshot_v2(p_event_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM private.quiz_edge_event_manifests WHERE event_id=p_event_id
    AND admission_settlement_version='v2_edge_manifest') THEN
    RETURN jsonb_build_object('found',true,'manifestReconciled',false,'readyForPublication',EXISTS (
      SELECT 1 FROM private.quiz_edge_award_receipts WHERE event_id=p_event_id));
  END IF;
  RETURN private.quiz_edge_legacy_reconciliation_snapshot_v2(p_event_id);
END;
$$;
REVOKE ALL ON FUNCTION private.quiz_edge_reconciliation_snapshot_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE private.quiz_edge_archive_signing_keys (
  id boolean PRIMARY KEY DEFAULT true CHECK (id), secret text NOT NULL CHECK(length(secret)>=32)
);
CREATE TABLE private.quiz_edge_archive_receipts (
  event_id uuid NOT NULL REFERENCES private.quiz_edge_event_manifests(event_id) ON DELETE CASCADE,
  room_id text NOT NULL, archive_key text NOT NULL, archive_sha256 text NOT NULL,
  room_checksum_sha256 text NOT NULL, attempt_count integer NOT NULL, seal_signature text NOT NULL, PRIMARY KEY(event_id,room_id)
);
CREATE TABLE private.quiz_edge_award_receipts (
  event_id uuid PRIMARY KEY REFERENCES private.quiz_edge_event_manifests(event_id) ON DELETE CASCADE,
  publication_version text NOT NULL, outcome jsonb NOT NULL
);
ALTER TABLE private.quiz_edge_archive_signing_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.quiz_edge_archive_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.quiz_edge_award_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_edge_archive_signing_keys,private.quiz_edge_archive_receipts,private.quiz_edge_award_receipts
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.record_quiz_room_archive_v2(
  p_event_id uuid,p_room_id text,p_archive_key text,p_archive_sha256 text,p_attempt_count integer,
  p_seal_signature text,p_room_checksum_sha256 text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE signature text; canonical text; m private.quiz_edge_event_manifests;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO STRICT m FROM private.quiz_edge_event_manifests WHERE event_id=p_event_id;
  IF m.admission_settlement_version <> 'v2_edge_manifest' OR NOT (p_room_id=ANY(m.expected_room_ids))
    OR p_attempt_count IS NULL OR p_attempt_count<0 OR p_archive_sha256 !~ '^[a-f0-9]{64}$'
    OR p_room_checksum_sha256 IS NULL OR p_archive_sha256 IS NULL OR p_room_checksum_sha256 !~ '^[a-f0-9]{64}$'
    OR p_archive_key IS DISTINCT FROM ('quiz-archive/v2/'||p_event_id::text||'/'||replace(p_room_id,':','%3A')||'.ndjson')
    THEN RAISE EXCEPTION 'invalid archive manifest'; END IF;
  canonical:=replace(json_build_array(p_event_id,p_room_id,p_attempt_count,p_room_checksum_sha256,p_archive_key,p_archive_sha256)::text,', ',',');
  SELECT translate(rtrim(encode(extensions.hmac(canonical,secret,'sha256'),'base64'),'='),'+/','-_')
    INTO STRICT signature FROM private.quiz_edge_archive_signing_keys WHERE id;
  IF p_seal_signature IS DISTINCT FROM signature THEN RAISE insufficient_privilege; END IF;
  INSERT INTO private.quiz_edge_archive_receipts VALUES(p_event_id,p_room_id,p_archive_key,p_archive_sha256,p_room_checksum_sha256,p_attempt_count,p_seal_signature)
    ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM private.quiz_edge_archive_receipts WHERE event_id=p_event_id AND room_id=p_room_id
    AND seal_signature=p_seal_signature) THEN RAISE EXCEPTION 'conflicting immutable room seal'; END IF;
  RETURN jsonb_build_object('ok',true);
END;
$$;
REVOKE ALL ON FUNCTION public.record_quiz_room_archive_v2(uuid,text,text,text,integer,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_quiz_room_archive_v2(uuid,text,text,text,integer,text,text)
  TO quiz_edge_batch_worker;
COMMIT;
