BEGIN;

-- Authorize the event hint used only after both result lookups miss. The
-- result route checks the exact publication marker on the event's shard.
CREATE FUNCTION public.get_quiz_manifest_result_recovery_scope_v2(p_event_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'customerId', customer.id, 'merchantId', event.merchant_id
  )
  FROM public.quiz_events AS event
  JOIN public.customers AS customer
    ON customer.merchant_id = event.merchant_id
    AND customer.user_id = (SELECT auth.uid())
    AND customer.deleted_at IS NULL
  WHERE event.id = p_event_id
    AND event.contract_version = 2
    AND event.backend_mode = 'edge_rooms'
    AND event.admission_settlement_version = 'v2_edge_manifest'
    AND event.mode = 'live'
    AND event.status IN ('scheduled', 'active', 'finalizing', 'completed')
    AND event.ends_at <= pg_catalog.statement_timestamp()
    AND pg_catalog.statement_timestamp() <
      COALESCE(event.edge_persisted_close_at, event.ends_at) + interval '168 hours'
  ORDER BY customer.created_at DESC, customer.id DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_quiz_manifest_result_recovery_scope_v2(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_quiz_manifest_result_recovery_scope_v2(uuid)
  TO authenticated;

COMMIT;
