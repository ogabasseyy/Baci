-- Dormant owner-only native order issuance. 189000 still owns coverage, lease
-- issuance and renewal. A bad receipt must not strand its provisional lease.
BEGIN;

CREATE FUNCTION jumia_order_private.native_order_selection(p_window uuid,p_lease uuid,p_observation uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  w jumia_order_private.work_window;
  l jumia_order_private.lease;
  deadline timestamptz;
  expiry_ms bigint;
  projected_config jsonb:='{}'::jsonb;
  selection jsonb;
BEGIN
  -- Issuance already holds these rows. Preserve work-window -> lease ->
  -- scope lock order, and require the observation use of this exact generation.
  SELECT * INTO w FROM jumia_order_private.work_window
    WHERE id=p_window AND active_lease_id=p_lease AND finished_at IS NULL AND superseded_by IS NULL
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO l FROM jumia_order_private.lease
    WHERE id=p_lease AND work_window_id=w.id AND integration_id=w.integration_id AND state='open'
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use
      WHERE observation_id=p_observation AND lease_id=l.id)
    OR l.prior_cursor IS NULL OR NOT isfinite(l.prior_cursor) OR NOT isfinite(l.upper_cursor)
    OR l.prior_cursor<>date_trunc('second',l.prior_cursor) OR l.upper_cursor<>date_trunc('second',l.upper_cursor)
    OR w.lower_cursor NOT BETWEEN greatest('epoch'::timestamptz,l.prior_cursor-interval '10 minutes') AND l.prior_cursor
    OR l.upper_cursor<=l.prior_cursor OR l.upper_cursor>l.prior_cursor+interval '1 day'
    OR jsonb_typeof(l.prior_config) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;

  -- lock_scope revalidates the persisted checkpoint, physical source/grant
  -- and exact sealed observation. Its deadline can only shorten the receipt.
  deadline:=jumia_order_private.lock_scope(l);
  IF deadline IS NULL THEN RETURN NULL; END IF;
  expiry_ms:=floor(extract(epoch FROM deadline)*1000)::bigint;
  IF l.prior_config ? 'orders' THEN
    IF jsonb_typeof(l.prior_config->'orders') IS DISTINCT FROM 'boolean' THEN RETURN NULL; END IF;
    projected_config:=jsonb_build_object('orders',l.prior_config->'orders');
  END IF;
  IF l.prior_config ? 'stock' THEN
    IF jsonb_typeof(l.prior_config->'stock') IS DISTINCT FROM 'boolean' THEN RETURN NULL; END IF;
    projected_config:=projected_config||jsonb_build_object('stock',l.prior_config->'stock');
  END IF;

  selection:=jsonb_build_object(
    'windowId',w.id,'leaseId',l.id,'credentialVersion',l.revision::text,
    'priorCursor',to_char(l.prior_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'checkpoint',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'expiresAt',expiry_ms,'environment',l.environment,
    'row',jsonb_build_object(
      'id',l.integration_id,'merchant_id',l.merchant_id,'shop_id',l.shop_id,
      'country_code',l.country_code,'marketplace_key',l.marketplace_key,
      'connection_method','self_authorization','jumia_authorization_id',l.authorization_id,
      'sync_config',projected_config,'platform','jumia','is_active',true));
  IF clock_timestamp()<l.opened_at OR jumia_operational_private.now_ms()>=expiry_ms THEN RETURN NULL; END IF;
  RETURN selection;
END $$;

CREATE FUNCTION jumia_order_private.open_native_order_selection(p_integration uuid,p_observation uuid,p_upper timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE issued uuid; selection jsonb; expected_lower timestamptz;
BEGIN
  issued:=jumia_order_private.open_native_order_window(p_integration,p_observation,p_upper);
  IF issued IS NULL THEN RETURN NULL; END IF;
  selection:=jumia_order_private.native_order_selection(issued,issued,p_observation);
  IF selection IS NULL OR selection#>>'{row,id}' IS DISTINCT FROM p_integration::text
    OR selection->>'checkpoint' IS DISTINCT FROM to_char(p_upper,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    THEN RAISE SQLSTATE 'PZ191'; END IF;
  -- Validate the persisted lower against the exact native opening rule. This
  -- compares under the already-held checkpoint/lease locks; it never supplies
  -- a computed lower to the consumer or an alternative source for renewal.
  SELECT greatest(c.first_floor,l.prior_cursor-interval '10 minutes') INTO expected_lower
    FROM jumia_order_private.lease l JOIN jumia_order_private.native_checkpoint c ON c.integration_id=l.integration_id
    WHERE l.id=issued AND l.integration_id=p_integration;
  IF NOT FOUND OR selection->>'updatedAfter' IS DISTINCT FROM to_char(expected_lower,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    OR jumia_operational_private.now_ms()>=(selection->>'expiresAt')::bigint THEN RAISE SQLSTATE 'PZ191'; END IF;
  RETURN selection;
-- This subtransaction owns both issuance and projection. A held projection
-- must restore the observation use and every write by the issuance primitive.
EXCEPTION WHEN SQLSTATE 'PZ191' OR data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_order_private.renew_native_order_selection(p_window uuid,p_old_lease uuid,p_observation uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE issued uuid; selection jsonb; retained_lower timestamptz; retained_prior timestamptz; retained_upper timestamptz;
BEGIN
  -- Retain the exact old bounds under the primitive's own first two locks,
  -- not by rebuilding the overlap from the new lease or the public cursor.
  SELECT lower_cursor INTO retained_lower FROM jumia_order_private.work_window
    WHERE id=p_window AND active_lease_id=p_old_lease AND finished_at IS NULL AND superseded_by IS NULL
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT prior_cursor,upper_cursor INTO retained_prior,retained_upper FROM jumia_order_private.lease
    WHERE id=p_old_lease AND work_window_id=p_window FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  issued:=jumia_order_private.renew_native_order_window(p_window,p_old_lease,p_observation);
  IF issued IS NULL THEN RETURN NULL; END IF;
  selection:=jumia_order_private.native_order_selection(p_window,issued,p_observation);
  IF selection IS NULL OR issued=p_old_lease
    OR selection->>'priorCursor' IS DISTINCT FROM to_char(retained_prior,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    OR selection->>'updatedAfter' IS DISTINCT FROM to_char(retained_lower,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    OR selection->>'checkpoint' IS DISTINCT FROM to_char(retained_upper,'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    OR jumia_operational_private.now_ms()>=(selection->>'expiresAt')::bigint
    THEN RAISE SQLSTATE 'PZ191'; END IF;
  RETURN selection;
EXCEPTION WHEN SQLSTATE 'PZ191' OR data_exception OR integrity_constraint_violation OR lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION
  jumia_order_private.native_order_selection(uuid,uuid,uuid),
  jumia_order_private.open_native_order_selection(uuid,uuid,timestamptz),
  jumia_order_private.renew_native_order_selection(uuid,uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
