-- Included by quiz_edge_manifest_settlement_v3.sql inside its fixture transaction.
CREATE FUNCTION pg_temp.assert_activated_archive_cancellation_guard(
  issued_event uuid, fixture_merchant uuid
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  staged_event uuid := gen_random_uuid();
  no_winner_event uuid := gen_random_uuid();
  fixture_id uuid;
  receipt_before jsonb;
BEGIN
  FOR fixture_id IN SELECT unnest(ARRAY[staged_event, no_winner_event]) LOOP
    SET LOCAL session_replication_role = replica;
    INSERT INTO public.quiz_events(
      id, merchant_id, slug, title, status, starts_at, ends_at, live_window_seconds, compliance_verified,
      mode, contract_version, rules_version, backend_mode, expected_room_count, admission_settlement_version,
      claim_window_seconds, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, edge_persisted_close_at
    ) VALUES (fixture_id, fixture_merchant, fixture_id::text, 'Archive cancellation fixture',
      CASE WHEN fixture_id = staged_event THEN 'active' ELSE 'completed' END,
      now() - interval '2 minutes', now() - interval '1 minute', 60, true, 'live', 2, 'instant-v2',
      'edge_rooms', 1, 'v2_edge_manifest', 60, 'free_skill_competition', 'Nigeria', 'synthetic fixture',
      to_timestamp(1700000001));
    INSERT INTO private.quiz_edge_event_manifests
      VALUES (fixture_id, 'v2_edge_manifest', ARRAY[fixture_id::text || ':room-0000']);
    INSERT INTO private.quiz_edge_award_receipts(event_id, publication_version, outcome, activated_at)
      VALUES (fixture_id, repeat('a', 64), '{"awardAttemptIds":[]}',
        CASE WHEN fixture_id = no_winner_event THEN now() END);
    SET LOCAL session_replication_role = origin;
  END LOOP;

  SET LOCAL session_replication_role = replica;
  INSERT INTO public.quiz_prize_reservations(id, event_id, merchant_id, product_id, inventory_kind, state)
    SELECT gen_random_uuid(), staged_event, fixture_merchant, product_id, 'unlimited', 'reserved'
    FROM public.quiz_prize_reservations WHERE event_id = issued_event;
  SET LOCAL session_replication_role = origin;
  UPDATE public.quiz_events SET status = 'cancelled' WHERE id = staged_event;
  IF NOT EXISTS (SELECT 1 FROM public.quiz_events WHERE id = staged_event AND status = 'cancelled')
    OR NOT EXISTS (SELECT 1 FROM public.quiz_prize_reservations
      WHERE event_id = staged_event AND state = 'released' AND release_reason = 'event_cancelled')
    THEN RAISE EXCEPTION 'staged archive cancellation did not release reservation'; END IF;

  FOR fixture_id IN SELECT unnest(ARRAY[issued_event, no_winner_event]) LOOP
    SELECT to_jsonb(receipt) INTO STRICT receipt_before
      FROM private.quiz_edge_award_receipts receipt WHERE event_id = fixture_id;
    BEGIN
      UPDATE public.quiz_events SET status = 'cancelled' WHERE id = fixture_id;
      RAISE EXCEPTION 'activated archive accepted cancellation';
    EXCEPTION WHEN SQLSTATE '55000' THEN
      IF SQLERRM <> 'activated quiz archive cannot be cancelled' THEN RAISE; END IF;
    END;
    IF NOT EXISTS (SELECT 1 FROM public.quiz_events WHERE id = fixture_id AND status = 'completed')
      OR (SELECT to_jsonb(receipt) FROM private.quiz_edge_award_receipts receipt WHERE event_id = fixture_id)
        IS DISTINCT FROM receipt_before
      THEN RAISE EXCEPTION 'rejected archive cancellation changed terminal outcome'; END IF;
  END LOOP;
END;
$$;
