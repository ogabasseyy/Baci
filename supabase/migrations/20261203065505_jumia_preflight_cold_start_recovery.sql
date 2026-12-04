-- Recover a missed first acquisition, never a traversal. The old receipt row
-- stays immutable; only its expired destination link may advance. Keep the
-- same two proof RPCs and separate worker claim/finish authority and grants.
CREATE FUNCTION jumia_pf.missed_first_acquisition(
  p_destination jumia_pf.destination,p_scope jsonb,p_now timestamptz
) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT NOT (p_destination).acquired AND NOT (p_destination).invalidated
    AND (p_destination).environment=p_scope->>'environment'
    AND (p_destination).authorization_id::text=p_scope->>'authorizationId'
    AND EXISTS (SELECT FROM jumia_pf.proof_receipt prior
      WHERE prior.id=(p_destination).proof_receipt_id AND prior.scope=p_scope
        AND prior.expires_at=(p_destination).proof_expires_at AND prior.expires_at<=p_now)
$$;

REVOKE ALL ON FUNCTION jumia_pf.missed_first_acquisition(jumia_pf.destination,jsonb,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_proof_writer,
  jumia_preflight_worker,jumia_quota_reserver,jumia_credential_loader;

CREATE OR REPLACE FUNCTION jumia_pf.freeze_connection_proof() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r jumia_pf.proof_receipt%ROWTYPE; c jsonb; t timestamptz;
BEGIN
  IF TG_TABLE_NAME='destination' THEN
    IF (NEW.proof_receipt_id,NEW.proof_expires_at) IS DISTINCT FROM (OLD.proof_receipt_id,OLD.proof_expires_at) THEN
      c:=jumia_pf.proof_allowed('stamp-receipt',NEW.environment);
      IF c IS NULL AND current_setting('role')='jumia_preflight_proof_writer' THEN
        RAISE lock_not_available;
      END IF;
      IF c IS NULL OR (c->>'jti') IS DISTINCT FROM NEW.proof_receipt_id::text
        OR (c->>'jumia_proof_batch') IS DISTINCT FROM OLD.batch_id::text
        OR NEW.acquired OR NEW.invalidated OR NEW.proof_receipt_id IS NOT DISTINCT FROM OLD.proof_receipt_id THEN
        RAISE EXCEPTION 'Immutable Jumia proof receipt';
      END IF;
      SELECT * INTO r FROM jumia_pf.proof_receipt WHERE id=NEW.proof_receipt_id;
      t:=clock_timestamp();
      IF NOT FOUND OR r.expires_at IS DISTINCT FROM NEW.proof_expires_at
        OR r.observed_at<OLD.proof_expires_at
        OR jumia_pf.missed_first_acquisition(OLD,r.scope,t) IS NOT TRUE THEN
        RAISE EXCEPTION 'Immutable Jumia proof receipt';
      END IF;
      IF r.expires_at<=t OR r.observed_at>t THEN RAISE lock_not_available; END IF;
    END IF;
    IF NOT OLD.acquired AND NEW.acquired AND NEW.proof_expires_at<=clock_timestamp() THEN
      RAISE lock_not_available;
    END IF;
  ELSIF TG_TABLE_NAME='connection_epoch' THEN
    IF TG_OP='DELETE' OR (to_jsonb(OLD)-'invalidated') IS DISTINCT FROM (to_jsonb(NEW)-'invalidated')
      OR (OLD.invalidated AND NOT NEW.invalidated) THEN
      RAISE EXCEPTION 'Immutable Jumia connection epoch';
    END IF;
  ELSE
    RAISE EXCEPTION 'Immutable Jumia proof receipt';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.read_jumia_preflight_proof_candidate(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE k uuid; scope jsonb; d jumia_pf.destination%ROWTYPE;
BEGIN
  IF jumia_pf.proof_allowed('read-candidate',p_environment) IS NULL THEN RETURN NULL; END IF;
  FOR k IN SELECT b.id FROM public.jumia_product_export_batches b
    JOIN jumia_pf.connection_epoch e ON e.integration_id=b.integration_id AND e.merchant_id=b.merchant_id
      AND NOT e.invalidated AND e.environment=p_environment AND e.established_at<=b.created_at
    LEFT JOIN jumia_pf.destination candidate ON candidate.batch_id=b.id
    WHERE b.status='preflight' AND (candidate.batch_id IS NULL OR (NOT candidate.acquired AND NOT candidate.invalidated
      AND candidate.environment=p_environment AND candidate.authorization_id=e.authorization_id
      AND candidate.proof_expires_at<=clock_timestamp()))
    -- Scope-ineligible expired rows may remain; rotate discovery so they
    -- do not permanently occupy every slot. This scan does not claim a page.
    ORDER BY random() LIMIT 8
  LOOP
    BEGIN
      scope:=jumia_pf.proof_scope(k,p_environment);
      IF scope IS NOT NULL THEN
        SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=k;
        IF (NOT FOUND OR jumia_pf.missed_first_acquisition(d,scope,clock_timestamp()) IS TRUE)
          AND private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,clock_timestamp()) IS TRUE
          AND jumia_pf.proof_allowed('read-candidate',p_environment) IS NOT NULL THEN RETURN scope; END IF;
      END IF;
      -- Do not hold locks on rejected candidates for the rest of this call.
      RAISE lock_not_available;
    EXCEPTION WHEN lock_not_available THEN CONTINUE;
    END;
  END LOOP;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.stamp_jumia_preflight_proof(p_receipt_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  c jsonb;
  env text;
  k uuid;
  scope jsonb;
  r jumia_pf.proof_receipt%ROWTYPE;
  d jumia_pf.destination%ROWTYPE;
  accepted_at timestamptz;
  t timestamptz;
BEGIN
  env:=current_setting('request.jwt.claims',true)::jsonb->>'jumia_proof_environment';
  c:=jumia_pf.proof_allowed('stamp-receipt',env);
  IF c IS NULL OR p_receipt_id IS NULL OR c->>'jti' IS DISTINCT FROM p_receipt_id::text
    OR (c->>'jumia_proof_batch' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') IS NOT TRUE THEN RETURN false; END IF;
  k:=(c->>'jumia_proof_batch')::uuid;
  -- This locks the destination before source and item validation and rejects
  -- any acquisition, reservation, attempt, feed, cancel, entitlement or drift.
  scope:=jumia_pf.proof_scope(k,env);
  IF scope IS NULL THEN RETURN false; END IF;
  SELECT * INTO r FROM jumia_pf.proof_receipt WHERE id=p_receipt_id AND purpose='exact-shop-duplicate-preflight'
    FOR SHARE NOWAIT;
  IF NOT FOUND OR r.scope IS DISTINCT FROM scope THEN RETURN false; END IF;
  SELECT b.created_at INTO accepted_at FROM public.jumia_product_export_batches b WHERE b.id=k;
  t:=clock_timestamp();
  IF r.observed_at<accepted_at OR r.observed_at>t OR r.expires_at<=t
    OR private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,t) IS NOT TRUE
    OR jumia_pf.proof_allowed('stamp-receipt',env) IS NULL THEN RETURN false; END IF;
  SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=k;
  IF FOUND THEN
    IF d.proof_receipt_id=r.id AND d.proof_expires_at=r.expires_at THEN RETURN true; END IF;
    IF jumia_pf.missed_first_acquisition(d,scope,t) IS NOT TRUE OR r.observed_at<d.proof_expires_at THEN
      RETURN false;
    END IF;
    UPDATE jumia_pf.destination SET proof_receipt_id=r.id,proof_expires_at=r.expires_at WHERE batch_id=k;
  ELSE
    INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at)
      VALUES(k,env,(scope->>'authorizationId')::uuid,r.id,r.expires_at);
  END IF;
  -- FK/index or trigger work can take time. Roll back either link change, not
  -- just its return value, if the signed/entitlement or receipt window closed.
  t:=clock_timestamp();
  IF r.expires_at<=t OR jumia_pf.proof_allowed('stamp-receipt',env) IS NULL
    OR private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,t) IS NOT TRUE THEN
    RAISE lock_not_available;
  END IF;
  RETURN true;
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.claim_jumia_export_preflight(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE k uuid; target uuid; t timestamptz;
BEGIN
  IF NOT jumia_pf.allowed() THEN RETURN NULL; END IF;
  t:=clock_timestamp();
  FOR k IN
    WITH eligible AS MATERIALIZED (
      SELECT b.id,b.updated_at,d.acquired,d.proof_expires_at
      FROM public.jumia_product_export_batches b JOIN jumia_pf.destination d ON d.batch_id=b.id
      WHERE b.status='preflight' AND NOT d.invalidated AND d.environment=p_environment
        AND jumia_pf.acquisition_is_current(d.acquired,d.proof_expires_at,t)
        AND NOT EXISTS (SELECT FROM public.jumia_product_export_batch_items i
          WHERE i.batch_id=b.id AND i.preflight_claim_deadline>t)
        AND EXISTS (SELECT FROM public.jumia_product_export_batch_items i
          LEFT JOIN jumia_pf.reservation r ON r.item_id=i.id
          WHERE i.batch_id=b.id AND i.duplicate_check_status IN ('queued','checking')
            AND coalesce(i.preflight_claim_deadline,'-infinity')<=t AND coalesce(r.due,'-infinity')<=t)
    ), cold AS (
      SELECT id,updated_at,proof_expires_at FROM eligible WHERE NOT acquired
        ORDER BY proof_expires_at NULLS LAST,updated_at,id LIMIT 8
    ), continuing AS (
      SELECT id,updated_at,random() AS rotate FROM eligible WHERE acquired ORDER BY rotate,id LIMIT 8
    ), shortlist AS (
      -- Reserve shortlist space for both classes. First acquisition competes
      -- by expiry; existing traversal still rotates past ineligible rows. Only
      -- rank the bounded shortlists, then try at most eight candidates total.
      SELECT id,updated_at,row_number() OVER (ORDER BY proof_expires_at NULLS LAST,updated_at,id) AS position FROM cold
      UNION ALL
      SELECT id,updated_at,row_number() OVER (ORDER BY rotate,id) AS position FROM continuing
    ) SELECT id FROM shortlist ORDER BY position,updated_at,id LIMIT 8
  LOOP
    BEGIN
      IF NOT jumia_pf.lock_scope(k,p_environment,true) THEN CONTINUE; END IF;
      t:=clock_timestamp();
      IF EXISTS (SELECT FROM public.jumia_product_export_batch_items WHERE batch_id=k
        AND preflight_claim_deadline>t) THEN CONTINUE; END IF;
      SELECT i.id INTO target FROM public.jumia_product_export_batch_items i
        JOIN jumia_pf.reservation r ON r.item_id=i.id
        WHERE i.batch_id=k AND i.duplicate_check_status IN ('queued','checking') AND r.due<=t
        ORDER BY r.due,i.id LIMIT 1;
      IF NOT FOUND THEN CONTINUE; END IF;
      IF EXISTS (SELECT FROM jumia_pf.reservation WHERE item_id=target AND started<=t-interval '48 hours') THEN
        UPDATE public.jumia_product_export_batches SET status='preflight_blocked',updated_at=t WHERE id=k;
        CONTINUE;
      END IF;
      UPDATE jumia_pf.reservation SET started=coalesce(started,t) WHERE item_id=target;
      UPDATE public.jumia_product_export_batch_items SET duplicate_check_status='checking',
        preflight_claim_token=gen_random_uuid(),preflight_claim_generation=preflight_claim_generation+1,
        preflight_claim_deadline=t+interval '90 seconds',updated_at=t WHERE id=target;
      UPDATE public.jumia_product_export_batches SET updated_at=t WHERE id=k;
      RETURN jumia_pf.snapshot(target);
    EXCEPTION WHEN lock_not_available THEN CONTINUE;
    END;
  END LOOP;
  RETURN NULL;
END $$;
