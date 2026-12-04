BEGIN;

-- Retain the existing customer, tester, regulatory, cancellation, and
-- publication checks. The origin winner snapshot is only for prize claims.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.get_quiz_leaderboard_public_v2(uuid)'::regprocedure);
  anchor text := 'WITH projected AS (';
  redirect text := $redirect$
IF v_event.backend_mode = 'edge_rooms'
    AND v_event.admission_settlement_version = 'v2_edge_manifest' THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'published', 'entries', '[]'::jsonb, 'current_player', NULL,
      'manifest_reader', pg_catalog.jsonb_build_object(
        'customerId', v_customer_id, 'merchantId', v_event.merchant_id
      )
    );
  END IF;

  $redirect$;
BEGIN
  IF strpos(definition, anchor) = 0 OR
    strpos(substring(definition FROM strpos(definition, anchor) + length(anchor)), anchor) > 0 THEN
    RAISE EXCEPTION 'unexpected origin quiz leaderboard projection';
  END IF;
  EXECUTE replace(definition, anchor, redirect || anchor);
END;
$migration$;

COMMIT;
