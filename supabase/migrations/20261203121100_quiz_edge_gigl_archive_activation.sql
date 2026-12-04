BEGIN;

ALTER TABLE private.quiz_edge_award_receipts ADD COLUMN activated_at timestamptz;

-- A receipt from an already-published deployment must replay without awarding again.
UPDATE private.quiz_edge_award_receipts receipt
SET activated_at = e.results_published_at
FROM public.quiz_events e
WHERE e.id = receipt.event_id AND e.results_published_at IS NOT NULL;

-- Keep candidate validation, canonical winner materialization and the signed replay
-- contract. The initial transaction only stages the decision.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.settle_quiz_edge_candidates_v3(uuid,text,text[],jsonb,integer,boolean,text)'::regprocedure
  );
  release_prize text := 'PERFORM private.release_quiz_prize_reservation_v2(e.id,''no_eligible_winner'');';
  transfer_prize text := 'PERFORM private.transfer_quiz_prize_to_winner_v2(e.id,winner."attemptId",winner."customerId");';
  publication_update text := $update$-- Existing publication triggers independently enforce repair readiness and the live runtime gate.
  UPDATE public.quiz_events SET status='completed',finalization_state=final_state,finalization_error_code=NULL,
    attempts_terminalized_at=clock_timestamp(),award_finalized_at=clock_timestamp(),results_published_at=clock_timestamp(),
    updated_at=clock_timestamp() WHERE id=e.id;$update$;
BEGIN
  IF strpos(definition, release_prize) = 0 OR strpos(definition, transfer_prize) = 0
     OR strpos(definition, publication_update) = 0 THEN
    RAISE EXCEPTION 'unexpected archive candidate settlement';
  END IF;
  definition := replace(definition, release_prize, '');
  definition := replace(definition, transfer_prize, '');
  definition := replace(definition, 'final_state text;', '');
  definition := replace(definition, 'final_state:=''no_winner'';', '');
  definition := replace(definition, ' final_state:=''awarded'';', '');
  definition := replace(definition, 'INSERT INTO private.quiz_edge_award_receipts VALUES',
    'INSERT INTO private.quiz_edge_award_receipts (event_id, publication_version, outcome) VALUES');
  EXECUTE replace(definition, publication_update,
    'UPDATE public.quiz_events SET status=''finalizing'', updated_at=clock_timestamp() WHERE id=e.id;');
END;
$migration$;

-- Keep the existing reconciliation RPC read-only. Legacy finalizers and the
-- publication triggers see the activated receipt, never a staged decision.
CREATE OR REPLACE FUNCTION private.quiz_edge_reconciliation_snapshot_v2(p_event_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE archive_snapshot jsonb;
BEGIN
  SELECT jsonb_build_object(
    'found', true,
    'manifestReconciled', false,
    'readyForPublication', receipts.activated_at IS NOT NULL,
    'archiveMerchantId', e.merchant_id,
    'archiveMode', e.mode,
    'archivePublicationVersion', receipts.publication_version,
    'archiveReadyForActivation', COALESCE(
      receipts.event_id IS NOT NULL AND e.backend_mode = 'edge_rooms'
        AND e.mode = 'live' AND e.status IN ('finalizing', 'completed')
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

CREATE FUNCTION public.activate_quiz_edge_archive_v3(p_event_id uuid, p_publication_version text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e public.quiz_events;
  receipt private.quiz_edge_award_receipts;
  winner_id uuid;
  winner_customer_id uuid;
  ready jsonb;
  finalized_at timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;

  SELECT * INTO STRICT e FROM public.quiz_events WHERE id = p_event_id FOR UPDATE;
  SELECT * INTO STRICT receipt FROM private.quiz_edge_award_receipts WHERE event_id = p_event_id;
  IF e.backend_mode <> 'edge_rooms' OR e.mode <> 'live'
     OR e.admission_settlement_version <> 'v2_edge_manifest'
     OR p_publication_version IS DISTINCT FROM receipt.publication_version THEN
    RAISE EXCEPTION 'invalid archive activation pin' USING ERRCODE = '22023';
  END IF;

  ready := jsonb_build_object(
    'archivePublicationVersion', receipt.publication_version,
    'archiveReadyForActivation', true
  );
  IF receipt.activated_at IS NOT NULL AND e.status = 'completed'
     AND e.results_published_at IS NOT NULL THEN
    RETURN ready;
  END IF;

  IF e.status <> 'finalizing' OR e.results_published_at IS NOT NULL
     OR NOT COALESCE(private.quiz_live_prize_regulatory_ready_v2(e.id), false)
     OR e.claim_window_seconds IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.quiz_runtime_control_v2 WHERE singleton AND production_phase AND production_approved
         AND updated_at >= clock_timestamp() - interval '30 seconds'
     ) THEN
    RETURN jsonb_set(ready, '{archiveReadyForActivation}', 'false');
  END IF;

  winner_id := (receipt.outcome #>> '{awardAttemptIds,0}')::uuid;
  IF winner_id IS NULL THEN
    PERFORM private.release_quiz_prize_reservation_v2(e.id, 'no_eligible_winner');
  ELSE
    SELECT a.customer_id INTO STRICT winner_customer_id FROM public.quiz_attempts a
    WHERE a.id = winner_id AND a.event_id = e.id;
    PERFORM private.transfer_quiz_prize_to_winner_v2(e.id, winner_id, winner_customer_id);
  END IF;

  -- The existing score-repair and live publication triggers now see the
  -- activation marker. A denied publication rolls back the marker and award.
  finalized_at := clock_timestamp();
  UPDATE private.quiz_edge_award_receipts SET activated_at = finalized_at WHERE event_id = e.id;
  UPDATE public.quiz_events SET status = 'completed',
    finalization_state = CASE WHEN winner_id IS NULL THEN 'no_winner' ELSE 'awarded' END,
    finalization_error_code = NULL, attempts_terminalized_at = finalized_at,
    award_finalized_at = finalized_at, results_published_at = finalized_at, updated_at = finalized_at
  WHERE id = e.id;

  RETURN ready;
END;
$$;
REVOKE ALL ON FUNCTION public.activate_quiz_edge_archive_v3(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_quiz_edge_archive_v3(uuid,text) TO quiz_edge_batch_worker;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.enforce_gigl_tracking_worker_request_scope()'::regprocedure);
  anchor text := '''/rpc/settle_quiz_edge_candidates_v3'',';
BEGIN
  IF strpos(definition, anchor) = 0 THEN RAISE EXCEPTION 'unexpected archive worker request guard'; END IF;
  EXECUTE replace(definition, anchor, anchor || '''/rpc/activate_quiz_edge_archive_v3'',');
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
