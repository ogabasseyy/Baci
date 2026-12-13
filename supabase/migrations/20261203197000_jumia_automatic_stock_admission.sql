-- Dormant automatic-only admission. No caller or worker grant is installed.
BEGIN;

CREATE FUNCTION jumia_stock_private.commit_automatic_stock_attempt(
  p_batch uuid,p_lease uuid,p_proof uuid,p_authority uuid,p_jti uuid,p_issued numeric,p_expires numeric,p_wire_sha text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  generation_state jsonb; members jsonb; member jsonb; applied jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on' THEN RETURN NULL; END IF;

  -- The 184000 read keeps its source and target locks through this same
  -- transaction. Never admit using an earlier observational read or callback.
  generation_state:=jumia_stock_private.read_stock_generation_state(p_batch,p_authority);
  members:=generation_state->'members';
  IF generation_state->'batchId' IS DISTINCT FROM to_jsonb(p_batch)
    OR generation_state->'leaseId' IS DISTINCT FROM to_jsonb(p_lease)
    OR generation_state->'proofId' IS DISTINCT FROM to_jsonb(p_proof)
    OR generation_state->'authorityId' IS DISTINCT FROM to_jsonb(p_authority)
    OR jsonb_typeof(members) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(members)<>1 THEN RETURN NULL; END IF;

  member:=members->0;
  applied:=member->'lastVerifiedApplied';
  IF jsonb_typeof(member->'mappingId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(member->'sellerSku') IS DISTINCT FROM 'string'
    OR jsonb_typeof(member->'outboundSid') IS DISTINCT FROM 'string'
    OR member->'decision' IS DISTINCT FROM '"pending"'::jsonb
    OR member->'reason' IS DISTINCT FROM '"quantity_differs"'::jsonb
    OR member#>'{latestGovernedSettlement,outcome}' IS DISTINCT FROM '"applied"'::jsonb
    OR jsonb_typeof(member->'desiredStock') IS DISTINCT FROM 'number'
    OR jsonb_typeof(applied->'stock') IS DISTINCT FROM 'number'
    OR member->'desiredStock'=applied->'stock' THEN RETURN NULL; END IF;

  -- Keep the existing exact wire, quota, entitlement and attempt checks.
  -- The adapter still must observe a durable commit; this receipt is provisional.
  RETURN jumia_stock_private.commit_source_stock_attempt(
    p_batch,p_lease,p_proof,p_authority,p_jti,p_issued,p_expires,p_wire_sha);
END $$;

REVOKE ALL ON FUNCTION jumia_stock_private.commit_automatic_stock_attempt(uuid,uuid,uuid,uuid,uuid,numeric,numeric,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_order_scheduler,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
