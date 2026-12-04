BEGIN;

-- Extend the existing worker reconciliation projection. Its legacy readiness
-- flag still drives the origin publication guard inside the award transaction.
-- Archive activation also needs the current regulatory decision and exact award
-- receipt version after all result shards have been written.
CREATE OR REPLACE FUNCTION private.quiz_edge_reconciliation_snapshot_v2(p_event_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  archive_snapshot jsonb;
BEGIN
  SELECT pg_catalog.jsonb_build_object(
    'found', true,
    'manifestReconciled', false,
    'readyForPublication', receipts.event_id IS NOT NULL,
    'archivePublicationVersion', receipts.publication_version,
    'archiveReadyForActivation', COALESCE(
      receipts.event_id IS NOT NULL AND e.backend_mode = 'edge_rooms'
        AND e.mode = 'live' AND e.status = 'completed'
        AND e.results_published_at IS NOT NULL
        AND private.quiz_live_prize_regulatory_ready_v2(e.id),
      false
    )
  )
  INTO archive_snapshot
  FROM private.quiz_edge_event_manifests manifests
  JOIN public.quiz_events e ON e.id = manifests.event_id
  LEFT JOIN private.quiz_edge_award_receipts receipts ON receipts.event_id = e.id
  WHERE manifests.event_id = p_event_id
    AND manifests.admission_settlement_version = 'v2_edge_manifest';

  IF FOUND THEN RETURN archive_snapshot; END IF;
  RETURN private.quiz_edge_legacy_reconciliation_snapshot_v2(p_event_id);
END;
$$;

COMMIT;
