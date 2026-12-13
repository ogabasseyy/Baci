-- Dormant owner-only receipt for an exact pre-effect contraction.
BEGIN;

CREATE FUNCTION jumia_order_private.contract_native_order_selection(p_window uuid,p_old_lease uuid,p_observation uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  retained_integration uuid;
  retained_lower timestamptz;
  retained_prior timestamptz;
  retained_upper timestamptz;
  midpoint timestamptz;
  issued uuid;
  selection jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  -- Keep the predecessor window -> lease order used by 193000 and retain
  -- its bounds without inheriting identity or traversal from the successor.
  SELECT integration_id,lower_cursor INTO retained_integration,retained_lower FROM jumia_order_private.work_window
    WHERE id=p_window AND active_lease_id=p_old_lease AND finished_at IS NULL AND superseded_by IS NULL
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT prior_cursor,upper_cursor INTO retained_prior,retained_upper FROM jumia_order_private.lease
    WHERE id=p_old_lease AND work_window_id=p_window AND integration_id=retained_integration AND state IN ('open','failed')
    FOR UPDATE NOWAIT;
  IF NOT FOUND OR retained_prior IS NULL OR NOT isfinite(retained_prior) OR NOT isfinite(retained_upper)
    OR retained_prior<>date_trunc('second',retained_prior) OR retained_upper<>date_trunc('second',retained_upper)
    OR retained_upper<=retained_prior OR retained_upper>retained_prior+interval '1 day' THEN RETURN NULL; END IF;
  midpoint:=retained_prior+floor(extract(epoch FROM (retained_upper-retained_prior))/2)*interval '1 second';
  IF midpoint<=retained_prior OR midpoint>=retained_upper THEN RETURN NULL; END IF;

  issued:=jumia_order_private.contract_native_order_window(p_window,p_old_lease,p_observation);
  IF issued IS NULL THEN RETURN NULL; END IF;
  selection:=jumia_order_private.native_order_selection(issued,issued,p_observation);
  IF selection IS NULL OR issued IN (p_window,p_old_lease)
    OR selection->>'windowId' IS DISTINCT FROM issued::text OR selection->>'leaseId' IS DISTINCT FROM issued::text
    OR selection#>>'{row,id}' IS DISTINCT FROM retained_integration::text
    OR selection->>'updatedAfter' IS DISTINCT FROM to_char(retained_lower,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    OR selection->>'priorCursor' IS DISTINCT FROM to_char(retained_prior,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    OR selection->>'checkpoint' IS DISTINCT FROM to_char(midpoint,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    OR jumia_operational_private.now_ms()>=coalesce((selection->>'expiresAt')::bigint,0)
    THEN RAISE SQLSTATE 'PZ194'; END IF;
  RETURN selection;
-- The exception block rolls back retirement, the successor and observation use as one unit.
EXCEPTION WHEN SQLSTATE 'PZ194' OR data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_order_private.contract_native_order_selection(uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
