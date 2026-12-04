BEGIN;

CREATE FUNCTION private.guard_activated_quiz_archive_cancellation_v3() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- The status update holds the event row lock used by archive activation.
  IF EXISTS (
    SELECT 1 FROM private.quiz_edge_award_receipts receipt
    WHERE receipt.event_id = OLD.id AND receipt.activated_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'activated quiz archive cannot be cancelled' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_activated_quiz_archive_cancellation_v3()
  FROM PUBLIC, anon, authenticated, service_role, quiz_edge_batch_worker;

CREATE TRIGGER guard_activated_quiz_archive_cancellation_v3
  BEFORE UPDATE OF status ON public.quiz_events FOR EACH ROW
  WHEN (
    OLD.status <> 'cancelled' AND NEW.status = 'cancelled'
    AND OLD.mode = 'live' AND OLD.backend_mode = 'edge_rooms'
    AND OLD.admission_settlement_version = 'v2_edge_manifest'
  )
  EXECUTE FUNCTION private.guard_activated_quiz_archive_cancellation_v3();

COMMIT;
