-- Private stock commit handoff. No HTTP endpoint, role grants or scheduler.
-- A statement result is provisional. An exclusive DB adapter must verify
-- the COMMIT command before this can be used for the single outbound POST.
BEGIN;
-- A preview may lack this issuer binding. Promotion may not.
ALTER TABLE jumia_stock_private.source_approval
  ADD COLUMN oauth_family_id uuid CHECK (connection_type='oauth' OR oauth_family_id IS NULL);
CREATE TABLE jumia_stock_private.dispatch_receipt (
  batch_id uuid PRIMARY KEY REFERENCES jumia_stock_private.batch(id),
  attempt_id uuid UNIQUE NOT NULL,
  authority_id uuid NOT NULL,
  wire_sha256 bytea NOT NULL CHECK (octet_length(wire_sha256)=32)
);
ALTER TABLE jumia_stock_private.dispatch_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_stock_private.dispatch_receipt
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
CREATE TRIGGER keep_dispatch_receipt BEFORE UPDATE OR DELETE ON jumia_stock_private.dispatch_receipt
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.keep_source_evidence();

CREATE FUNCTION jumia_stock_private.commit_source_stock_attempt(
  p_batch uuid,p_lease uuid,p_proof uuid,p_authority uuid,p_jti uuid,p_issued numeric,p_expires numeric,p_wire_sha text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  tenant uuid; b jumia_stock_private.batch%ROWTYPE; a jumia_stock_private.source_approval%ROWTYPE;
  f jumia_stock_private.source_frame%ROWTYPE; mapping_count integer; wire_hash text;
  attempt uuid; sampled timestamptz; finished timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on'
    OR p_wire_sha COLLATE "C" !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
  SELECT merchant_id INTO tenant FROM jumia_stock_private.batch WHERE id=p_batch AND state='new';
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- The immediate merchant FK fences inserts and reparenting; lock existing
  -- mappings before the exact alias probe to fence edits in either namespace
  -- or another shop. Refuse an oversized read set without taking quota.
  PERFORM 1 FROM public.merchants WHERE id=tenant FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO b FROM jumia_stock_private.batch
    WHERE id=p_batch AND lease_id=p_lease AND proof_id=p_proof AND merchant_id=tenant AND state='new'
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO a FROM jumia_stock_private.source_approval WHERE batch_id=b.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<a.observed_at OR sampled>=a.expires_at
    OR private.merchant_has_marketplace_sync_v1(tenant,sampled) IS NOT TRUE THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_mappings WHERE merchant_id=tenant ORDER BY id LIMIT 1001 FOR SHARE NOWAIT;
  GET DIAGNOSTICS mapping_count=ROW_COUNT;
  IF mapping_count>1000 OR EXISTS (SELECT FROM jumia_stock_private.batch_member WHERE batch_id=b.id)
    OR jumia_stock_private.recheck_source_frame(b.id) IS NOT TRUE THEN RETURN NULL; END IF;
  IF b.connection_type='self_authorization' THEN
    IF a.authorization_id IS DISTINCT FROM p_authority THEN RETURN NULL; END IF;
  ELSE
    -- Prove the exact still-current enrolled family. Never read its sealed
    -- token envelope and never trust the legacy integration's OAuth marker.
    IF a.oauth_family_id IS DISTINCT FROM p_authority
      OR jumia_oauth_private.lock_member(p_authority,tenant,b.environment,b.integration_id,b.shop_id) IS NOT TRUE
    THEN RETURN NULL; END IF;
    PERFORM 1 FROM jumia_oauth_private.family fam WHERE fam.id=p_authority AND fam.merchant_id=tenant
      AND fam.environment=b.environment AND fam.revision=b.credential_revision
      AND fam.revision_at<=a.observed_at AND fam.pending_claim_id IS NULL
      AND fam.token_expires_at>=a.expires_at FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  SELECT * INTO f FROM jumia_stock_private.source_frame WHERE batch_id=b.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- The preview is ordered by mapping UUID. Match the transport's exact
  -- compact JSON projection (only the three documented keys, exact SKU).
  SELECT encode(sha256(convert_to('{"products":['||string_agg(
    '{"sellerSku":'||to_json(item->>'sellerSku')::text||',"id":'||to_json(item->>'id')::text||
    ',"stock":'||(item->>'stock')||'}',',' ORDER BY pos)||']}','UTF8')),'hex')
    INTO wire_hash FROM jsonb_array_elements(f.wire_products) WITH ORDINALITY AS w(item,pos);
  finished:=clock_timestamp();
  IF wire_hash COLLATE "C" IS DISTINCT FROM p_wire_sha COLLATE "C" OR finished<sampled
    OR finished>=a.expires_at THEN RETURN NULL; END IF;
  INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
    SELECT b.id,(item->>'mappingId')::uuid,item->>'sellerSku',(item->>'id')::uuid,(item->>'stock')::integer
    FROM jsonb_array_elements(f.wire_products) AS w(item);
  attempt:=jumia_stock_private.claim_bound_attempt(b.id,p_lease,p_proof,p_jti,p_issued,p_expires);
  -- Denial must roll back the staged members as well as any provisional quota.
  IF attempt IS NULL THEN RAISE lock_not_available; END IF;
  INSERT INTO jumia_stock_private.dispatch_receipt(batch_id,attempt_id,authority_id,wire_sha256)
    VALUES(b.id,attempt,p_authority,decode(wire_hash,'hex'));
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=a.expires_at OR finished>=to_timestamp(p_expires::double precision)
    OR private.merchant_has_marketplace_sync_v1(tenant,finished) IS NOT TRUE THEN RAISE lock_not_available; END IF;
  RETURN jsonb_build_object('status','provisional','batchId',b.id,'leaseId',p_lease,'proofId',p_proof,
    'authorityId',p_authority,'permitId',p_jti,'wireSha256',wire_hash,'attemptId',attempt);
EXCEPTION WHEN lock_not_available OR unique_violation OR data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION jumia_stock_private.commit_source_stock_attempt(uuid,uuid,uuid,uuid,uuid,numeric,numeric,text)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
COMMIT;
