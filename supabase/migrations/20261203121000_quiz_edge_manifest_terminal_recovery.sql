BEGIN;

-- Recover archive attempts from their versioned shards even when only the
-- winner has a canonical origin attempt. Preserve the legacy resume contract.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.resume_quiz_attempt_v2(uuid,text)'::regprocedure);
  anchor text := 'SELECT attempt.id';
  redirect text := $redirect$
IF v_customer_id IS NOT NULL AND v_event.backend_mode = 'edge_rooms'
    AND v_event.admission_settlement_version = 'v2_edge_manifest'
    AND v_event.mode = 'live' AND v_event.status IN ('scheduled', 'active', 'finalizing', 'completed')
    AND v_event.ends_at <= pg_catalog.clock_timestamp()
    AND pg_catalog.clock_timestamp() <
      COALESCE(v_event.edge_persisted_close_at, v_event.ends_at) + interval '168 hours' THEN
    RETURN pg_catalog.jsonb_build_object(
      'availability', 'unavailable',
      'serverNow', pg_catalog.clock_timestamp(),
      'eventEndsAt', v_event.ends_at,
      'manifest_reader', pg_catalog.jsonb_build_object(
        'customerId', v_customer_id, 'merchantId', v_event.merchant_id
      )
    );
  END IF;

  $redirect$;
  position_of_anchor integer := strpos(definition, anchor);
  customer_lookup integer := strpos(definition, 'INTO v_customer_id');
BEGIN
  -- The first attempt lookup follows the existing authenticated customer lookup.
  IF position_of_anchor = 0 OR customer_lookup = 0 OR customer_lookup >= position_of_anchor THEN
    RAISE EXCEPTION 'unexpected quiz attempt resume projection';
  END IF;
  EXECUTE overlay(definition PLACING redirect || anchor FROM position_of_anchor FOR length(anchor));
END;
$migration$;

COMMIT;
