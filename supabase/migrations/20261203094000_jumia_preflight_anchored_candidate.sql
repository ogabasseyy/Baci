-- A distinct signed purpose for the source-only scheduler. Preserve the
-- existing RPC signature, grants and historical reader for dormant fixtures.
CREATE OR REPLACE FUNCTION public.read_jumia_preflight_proof_candidate(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  purpose text; anchored boolean; k uuid; scope jsonb; d jumia_pf.destination%ROWTYPE;
  shortlisted_at timestamptz; checked_at timestamptz;
BEGIN
  BEGIN
    purpose:=current_setting('request.jwt.claims',true)::jsonb->>'jumia_proof_context';
  EXCEPTION WHEN data_exception THEN RETURN NULL;
  END;
  IF purpose IS NULL OR purpose COLLATE "C" NOT IN ('read-candidate','read-anchored-candidate')
    OR jumia_pf.proof_allowed(purpose,p_environment) IS NULL THEN RETURN NULL; END IF;

  anchored:=purpose='read-anchored-candidate';
  -- Same as issuance: the post-lock slot check must see a writer who
  -- committed after the shortlist, not an older fixed transaction snapshot.
  IF anchored AND current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  shortlisted_at:=clock_timestamp();
  FOR k IN SELECT b.id FROM public.jumia_product_export_batches b
    JOIN jumia_pf.connection_epoch e ON e.integration_id=b.integration_id AND e.merchant_id=b.merchant_id
      AND NOT e.invalidated AND e.environment=p_environment AND e.established_at<=b.created_at
    LEFT JOIN jumia_pf.destination candidate ON candidate.batch_id=b.id
    WHERE b.status='preflight' AND (candidate.batch_id IS NULL OR (NOT candidate.acquired AND NOT candidate.invalidated
      AND candidate.environment=p_environment AND candidate.authorization_id=e.authorization_id
      AND candidate.proof_expires_at<=clock_timestamp()))
    AND (NOT anchored OR (isfinite(b.created_at) AND b.created_at<=shortlisted_at
      AND EXISTS (SELECT FROM jumia_pf.batch_connection_epoch x WHERE x.batch_id=b.id AND x.epoch_id=e.epoch_id)
      AND NOT EXISTS (SELECT FROM jumia_pf.shops_observation o WHERE o.kind='accepted-proof' AND o.target_id=b.id
        AND o.state<>'invalidated' AND o.expires_at>shortlisted_at)))
    -- Lock at most eight after filtering, with the same cold rotation.
    ORDER BY random() LIMIT 8
  LOOP
    BEGIN
      scope:=jumia_pf.proof_scope(k,p_environment);
      IF scope IS NOT NULL THEN
        SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=k;
        checked_at:=clock_timestamp();
        IF (NOT FOUND OR jumia_pf.missed_first_acquisition(d,scope,checked_at) IS TRUE)
          AND (NOT anchored OR (EXISTS (SELECT FROM jumia_pf.batch_connection_epoch x
            JOIN public.jumia_product_export_batches b ON b.id=x.batch_id
            WHERE x.batch_id=k AND x.epoch_id=(scope->>'epochId')::uuid AND isfinite(b.created_at) AND b.created_at<=checked_at)
            AND NOT EXISTS (SELECT FROM jumia_pf.shops_observation o WHERE o.kind='accepted-proof' AND o.target_id=k
              AND o.state<>'invalidated' AND o.expires_at>checked_at)))
          AND private.merchant_has_marketplace_sync_v1((scope->>'merchantId')::uuid,clock_timestamp()) IS TRUE
          AND jumia_pf.proof_allowed(purpose,p_environment) IS NOT NULL THEN RETURN scope; END IF;
      END IF;
      -- Discard canonical locks on rejected targets before trying again.
      RAISE lock_not_available;
    EXCEPTION WHEN lock_not_available THEN CONTINUE;
    END;
  END LOOP;
  RETURN NULL;
END $$;
