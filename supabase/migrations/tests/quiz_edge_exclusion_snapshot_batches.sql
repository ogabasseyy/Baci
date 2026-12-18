CREATE FUNCTION pg_temp.assert_edge_exclusion_snapshot_batches(
  fixture_event_id uuid, fixture_merchant_id uuid, version text,
  rooms text[], candidates jsonb
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  low_id uuid := '00000000-0000-0000-0000-000000000001';
  retained_id uuid;
  early_cursor text;
  page jsonb;
BEGIN
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id)
  SELECT fixture_merchant_id, gen_random_uuid() FROM generate_series(1,503);

  page := public.read_quiz_edge_exclusions_v3(fixture_event_id, version, NULL, 1);
  IF page IS DISTINCT FROM '{"pending":true}'::jsonb
    THEN RAISE EXCEPTION 'exclusions exposed a page before capture was complete'; END IF;
  IF (SELECT count(*) FROM private.quiz_edge_exclusion_items WHERE event_id = fixture_event_id) <> 500
    OR NOT EXISTS (SELECT 1 FROM private.quiz_edge_exclusion_snapshots
      WHERE event_id = fixture_event_id AND NOT capture_complete)
    THEN RAISE EXCEPTION 'exclusions did not stop at one pending batch'; END IF;

  SELECT item.subject, item.page_key INTO STRICT retained_id, early_cursor
  FROM private.quiz_edge_exclusion_items item
  JOIN public.quiz_deleted_customer_tombstones tombstone
    ON tombstone.customer_id = item.subject AND tombstone.merchant_id = fixture_merchant_id
  WHERE item.event_id = fixture_event_id AND item.kind = 'deletedCustomer'
  ORDER BY item.page_key LIMIT 1;
  BEGIN
    PERFORM public.read_quiz_edge_exclusions_v3(fixture_event_id, version, early_cursor, 1);
    RAISE EXCEPTION 'unfinished exclusions accepted page cursor';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.read_quiz_edge_exclusions_v3(fixture_event_id, repeat('f',64), NULL, 1);
    RAISE EXCEPTION 'unfinished exclusions accepted wrong publication version';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'conflicting eligibility snapshot version' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.settle_quiz_edge_candidates_v3(fixture_event_id, version, rooms, candidates, 0, true,
      private.quiz_edge_candidate_proof_v3(fixture_event_id, version, rooms, 0, true, candidates));
    RAISE EXCEPTION 'unfinished exclusions accepted provisional settlement';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'eligibility snapshot missing' THEN RAISE; END IF;
  END;

  -- A new key sorting before already copied deletions must still be captured.
  DELETE FROM public.quiz_deleted_customer_tombstones
  WHERE merchant_id = fixture_merchant_id AND customer_id = retained_id;
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id)
  VALUES (fixture_merchant_id, low_id);
  page := public.read_quiz_edge_exclusions_v3(fixture_event_id, version, NULL, 1);
  IF page ? 'pending' OR page->>'nextCursor' IS NULL
    OR NOT EXISTS (SELECT 1 FROM private.quiz_edge_exclusion_snapshots
      WHERE event_id = fixture_event_id AND capture_complete)
    OR (SELECT count(*) FROM private.quiz_edge_exclusion_items
      WHERE event_id = fixture_event_id AND kind = 'deletedCustomer'
        AND subject IN (low_id, retained_id)) <> 2
    OR EXISTS (SELECT 1 FROM private.quiz_edge_award_receipts WHERE event_id = fixture_event_id)
    THEN RAISE EXCEPTION 'resumed exclusions dropped a restriction or leaked a provisional award'; END IF;
  -- Roll back this stress fixture while propagating every assertion failure.
  RAISE SQLSTATE 'QZ099';
EXCEPTION WHEN SQLSTATE 'QZ099' THEN NULL;
END;
$$;
