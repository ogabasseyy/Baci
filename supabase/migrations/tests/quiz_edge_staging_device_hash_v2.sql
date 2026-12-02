-- Regression test for edge-only device_hash staging and materialization into
-- public.quiz_attempt_devices (COALESCE(staging.device_hash, admission.device_hash)).
BEGIN;

INSERT INTO auth.users(id, email)
VALUES
  ('88000000-0000-4000-8000-000000000001', 'edge-only@example.test'),
  ('88000000-0000-4000-8000-000000000002', 'legacy-adm@example.test'),
  ('88000000-0000-4000-8000-000000000003', 'invalid-hash@example.test');

SET LOCAL session_replication_role = replica;

INSERT INTO public.merchants(id, email, business_name, slug)
VALUES (
  '88000000-0000-4000-8000-000000000010',
  'edge-hash-merchant@example.test',
  'Edge Hash Merchant',
  'edge-hash-merchant'
);

INSERT INTO public.customers(id, merchant_id, user_id, email, username)
VALUES
  ('88000000-0000-4000-8000-000000000011', '88000000-0000-4000-8000-000000000010', '88000000-0000-4000-8000-000000000001', 'edge-only@example.test', 'edgeonly'),
  ('88000000-0000-4000-8000-000000000012', '88000000-0000-4000-8000-000000000010', '88000000-0000-4000-8000-000000000002', 'legacy-adm@example.test', 'legacyadm'),
  ('88000000-0000-4000-8000-000000000013', '88000000-0000-4000-8000-000000000010', '88000000-0000-4000-8000-000000000003', 'invalid-hash@example.test', 'invalidhash');

INSERT INTO public.quiz_events(
  id, merchant_id, slug, title, status, starts_at, ends_at,
  live_window_seconds, compliance_verified, mode, contract_version,
  backend_mode, expected_room_count, edge_persisted_close_at,
  rules_version, regulatory_basis, regulatory_jurisdiction,
  regulatory_evidence_ref
) VALUES (
  '88000000-0000-4000-8000-000000000020',
  '88000000-0000-4000-8000-000000000010',
  'edge-device-hash-proof', 'Edge device hash proof', 'completed',
  pg_catalog.clock_timestamp() - interval '10 minutes',
  pg_catalog.clock_timestamp() - interval '1 minute',
  540, true, 'live', 2, 'edge_rooms', 1,
  pg_catalog.clock_timestamp() - interval '30 seconds',
  'live-v2', 'free_skill_competition', 'Nigeria', 'migration-proof-ref'
);

-- Only the legacy customer has an origin quiz_event_admissions row.
INSERT INTO public.quiz_event_admissions(
  id, event_id, merchant_id, customer_id, user_id, room_id, room_index,
  device_hash, leaderboard_username, rules_version, terms_accepted_at,
  check_in_request_id, app_version, platform, integrity_tier
) VALUES (
  '88000000-0000-4000-8000-000000000032',
  '88000000-0000-4000-8000-000000000020',
  '88000000-0000-4000-8000-000000000010',
  '88000000-0000-4000-8000-000000000012',
  '88000000-0000-4000-8000-000000000002',
  '88000000-0000-4000-8000-000000000020:room-0000', 0,
  pg_catalog.repeat('b', 64), 'legacyadm', 'live-v2',
  pg_catalog.clock_timestamp() - interval '9 minutes',
  '88000000-0000-4000-8000-000000000042', '2.11.0', 'android', 'device'
);

INSERT INTO private.quiz_edge_room_seals(
  event_id, room_id, persisted_close_at, event_status,
  attempt_count, answer_count, batch_ids, batch_count, room_checksum_sha256
) VALUES (
  '88000000-0000-4000-8000-000000000020',
  '88000000-0000-4000-8000-000000000020:room-0000',
  pg_catalog.clock_timestamp() - interval '30 seconds',
  'completed', 3, 0, ARRAY['batch-device-hash-1'], 1, pg_catalog.repeat('c', 64)
);

SET LOCAL session_replication_role = origin;

SELECT pg_catalog.set_config(
  'request.jwt.claims',
  '{"role":"quiz_edge_batch_worker"}',
  true
);

DO $$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_event_id uuid := '88000000-0000-4000-8000-000000000020';
  v_room_id text := '88000000-0000-4000-8000-000000000020:room-0000';
  v_hash_edge text;
  v_hash_legacy text;
  v_count_invalid integer;
BEGIN
  PERFORM public.ingest_quiz_edge_attempt_batch_v2(
    v_event_id,
    v_room_id,
    'batch-device-hash-1',
    pg_catalog.repeat('d', 64),
    3,
    0,
    pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'attempt_id', '88000000-0000-4000-8000-000000000101',
        'admission_id', '88000000-0000-4000-8000-000000000031',
        'customer_id', '88000000-0000-4000-8000-000000000011',
        'device_hash', pg_catalog.repeat('a', 64),
        'attempt_number', 1, 'integrity_tier', 'device',
        'leaderboard_username', 'edgeonly', 'rules_version', 'live-v2',
        'terms_accepted_at', v_now - interval '8 minutes',
        'app_version', '2.11.0', 'platform', 'android',
        'start_request_id', '88000000-0000-4000-8000-000000000201',
        'started_at', v_now - interval '8 minutes',
        'submitted_at', v_now - interval '7 minutes',
        'close_reason', 'completed',
        'bundle_checksum_sha256', pg_catalog.repeat('1', 64),
        'answers', '[]'::jsonb
      ),
      pg_catalog.jsonb_build_object(
        'attempt_id', '88000000-0000-4000-8000-000000000102',
        'admission_id', '88000000-0000-4000-8000-000000000032',
        'customer_id', '88000000-0000-4000-8000-000000000012',
        'attempt_number', 1, 'integrity_tier', 'device',
        'leaderboard_username', 'legacyadm', 'rules_version', 'live-v2',
        'terms_accepted_at', v_now - interval '8 minutes',
        'app_version', '2.11.0', 'platform', 'android',
        'start_request_id', '88000000-0000-4000-8000-000000000202',
        'started_at', v_now - interval '8 minutes',
        'submitted_at', v_now - interval '7 minutes',
        'close_reason', 'completed',
        'bundle_checksum_sha256', pg_catalog.repeat('2', 64),
        'answers', '[]'::jsonb
      ),
      pg_catalog.jsonb_build_object(
        'attempt_id', '88000000-0000-4000-8000-000000000103',
        'admission_id', '88000000-0000-4000-8000-000000000033',
        'customer_id', '88000000-0000-4000-8000-000000000013',
        'device_hash', 'not-a-valid-64-hex-hash',
        'attempt_number', 1, 'integrity_tier', 'device',
        'leaderboard_username', 'invalidhash', 'rules_version', 'live-v2',
        'terms_accepted_at', v_now - interval '8 minutes',
        'app_version', '2.11.0', 'platform', 'android',
        'start_request_id', '88000000-0000-4000-8000-000000000203',
        'started_at', v_now - interval '8 minutes',
        'submitted_at', v_now - interval '7 minutes',
        'close_reason', 'completed',
        'bundle_checksum_sha256', pg_catalog.repeat('3', 64),
        'answers', '[]'::jsonb
      )
    ),
    0,
    1
  );

  PERFORM private.score_and_materialize_edge_quiz_event_v2(v_event_id);

  SELECT device_hash INTO v_hash_edge
  FROM public.quiz_attempt_devices
  WHERE attempt_id = '88000000-0000-4000-8000-000000000101';
  IF v_hash_edge IS DISTINCT FROM pg_catalog.repeat('a', 64) THEN
    RAISE EXCEPTION 'edge-only attempt lost staged device_hash: %', v_hash_edge;
  END IF;

  SELECT device_hash INTO v_hash_legacy
  FROM public.quiz_attempt_devices
  WHERE attempt_id = '88000000-0000-4000-8000-000000000102';
  IF v_hash_legacy IS DISTINCT FROM pg_catalog.repeat('b', 64) THEN
    RAISE EXCEPTION 'legacy attempt failed to fall back to admission device_hash: %', v_hash_legacy;
  END IF;

  SELECT pg_catalog.count(*)::integer INTO v_count_invalid
  FROM public.quiz_attempt_devices
  WHERE attempt_id = '88000000-0000-4000-8000-000000000103';
  IF v_count_invalid <> 0 THEN
    RAISE EXCEPTION 'invalid device_hash unexpectedly created quiz_attempt_devices row';
  END IF;
END;
$$;

ROLLBACK;
