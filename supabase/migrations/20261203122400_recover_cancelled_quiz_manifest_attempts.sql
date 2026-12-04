BEGIN;

CREATE OR REPLACE FUNCTION public.get_quiz_manifest_result_recovery_scope_v2(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'customerId', customer.id,
    'merchantId', event.merchant_id,
    'cancelledRoomId', admission.room_id
  ))
  FROM public.quiz_events AS event
  JOIN private.quiz_edge_event_manifests AS manifest
    ON manifest.event_id = event.id AND manifest.admission_settlement_version = 'v2_edge_manifest'
  JOIN public.customers AS customer
    ON customer.merchant_id = event.merchant_id
    AND customer.user_id = (SELECT auth.uid())
    AND customer.deleted_at IS NULL
  LEFT JOIN public.quiz_event_admissions AS admission
    ON event.status = 'cancelled'
    AND admission.event_id = event.id
    AND admission.merchant_id = event.merchant_id
    AND admission.user_id = customer.user_id
    AND admission.customer_id = customer.id
    AND admission.status IN ('admitted', 'cancelled')
    AND admission.room_id = ANY(manifest.expected_room_ids)
  WHERE event.id = p_event_id
    AND event.contract_version = 2
    AND event.backend_mode = 'edge_rooms'
    AND event.admission_settlement_version = 'v2_edge_manifest'
    AND event.mode = 'live'
    AND event.status IN ('scheduled', 'active', 'finalizing', 'completed', 'cancelled')
    AND (
      (event.status = 'cancelled' AND admission.room_id IS NOT NULL)
      OR (event.status <> 'cancelled' AND event.ends_at <= pg_catalog.statement_timestamp())
    )
    AND pg_catalog.statement_timestamp() <
      COALESCE(event.edge_persisted_close_at, event.ends_at) + interval '168 hours'
  ORDER BY customer.created_at DESC, customer.id DESC
  LIMIT 1;
$$;

-- Only change the already-scoped manifest redirect. The historical resume,
-- device binding and timeout writer for origin-backed attempts stay intact.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef('public.resume_quiz_attempt_v2(uuid,text)'::regprocedure);
  anchor text := $anchor$v_event.status IN ('scheduled', 'active', 'finalizing', 'completed')
    AND v_event.ends_at <= pg_catalog.clock_timestamp()$anchor$;
  replacement text := $replacement$v_event.status IN ('scheduled', 'active', 'finalizing', 'completed', 'cancelled')
    AND (v_event.status = 'cancelled' OR v_event.ends_at <= pg_catalog.clock_timestamp())$replacement$;
BEGIN
  IF pg_catalog.strpos(definition, anchor) = 0 THEN
    RAISE EXCEPTION 'unexpected quiz manifest recovery redirect';
  END IF;
  EXECUTE pg_catalog.replace(definition, anchor, replacement);
END;
$migration$;

COMMIT;
