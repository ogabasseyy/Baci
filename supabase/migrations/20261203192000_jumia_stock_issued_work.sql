-- Owner-only read of a committed 187000 issuance. No credential, generalized
-- source inspection, quota, claim, or permission changes.
BEGIN;

CREATE FUNCTION jumia_stock_private.load_issued_stock_work(
  p_batch uuid,p_proof uuid,p_observation uuid,p_mapping uuid,p_scope jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  t jumia_stock_private.target_lookup%ROWTYPE;
  i jumia_stock_private.target_issuance%ROWTYPE;
  b jumia_stock_private.batch%ROWTYPE;
  a jumia_stock_private.source_approval%ROWTYPE;
  f jumia_stock_private.source_frame%ROWTYPE;
  observation jsonb; authority uuid; n bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR jsonb_typeof(p_scope)<>'object' OR octet_length(p_scope::text)>2048 THEN RETURN NULL; END IF;

  -- Lookup/issuance records are immutable. Acquire merchant before the new
  -- batch (same ordering as 182000), and keep locks only for this projection.
  SELECT * INTO t FROM jumia_stock_private.target_lookup
    WHERE id=p_proof AND observation_id=p_observation AND mapping_id=p_mapping AND scope=p_scope;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO i FROM jumia_stock_private.target_issuance WHERE lookup_id=t.id AND batch_id=p_batch;
  IF NOT FOUND OR i.mapping_id IS DISTINCT FROM t.mapping_id OR i.seller_sku IS DISTINCT FROM t.source->>'sellerSku'
    THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants WHERE id=t.merchant_id FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO b FROM jumia_stock_private.batch
    WHERE id=i.batch_id AND proof_id=t.id AND merchant_id=t.merchant_id AND state='new' FOR UPDATE NOWAIT;
  IF NOT FOUND OR clock_timestamp()>=b.proof_until OR b.lease_until<>b.proof_until+interval '30 seconds'
    OR ROW(b.environment,b.integration_id::text,b.shop_id::text,b.marketplace_key,b.connection_type,b.credential_revision::text)
      IS DISTINCT FROM ROW(p_scope->>'environment',p_scope->>'integrationId',p_scope->>'shopId',
        t.marketplace->>'marketplaceKey',p_scope->>'connectionType',p_scope->>'grantRevision')
    OR ROW(i.environment,i.shop_id) IS DISTINCT FROM ROW(b.environment,b.shop_id)
    OR EXISTS(SELECT FROM jumia_stock_private.dispatch_receipt WHERE batch_id=b.id)
    OR EXISTS(SELECT FROM jumia_stock_private.batch_member WHERE batch_id=b.id)
    THEN RETURN NULL; END IF;

  observation:=jumia_operational_private.read_observation(p_observation,p_scope);
  IF observation IS NULL OR observation->'stockMarketplace' IS DISTINCT FROM t.marketplace
    OR b.proof_until>to_timestamp(least(t.expires_ms,(observation->>'expiresAt')::bigint)/1000.0)
    THEN RETURN NULL; END IF;
  SELECT * INTO a FROM jumia_stock_private.source_approval WHERE batch_id=b.id;
  authority:=(CASE WHEN b.connection_type='oauth' THEN p_scope->>'familyId' ELSE p_scope->>'authorizationId' END)::uuid;
  IF NOT FOUND OR a.country_code IS DISTINCT FROM t.marketplace->>'countryCode'
    OR a.expires_at IS DISTINCT FROM b.proof_until
    OR authority IS DISTINCT FROM (CASE WHEN b.connection_type='oauth' THEN a.oauth_family_id ELSE a.authorization_id END)
    OR jumia_stock_private.recheck_source_frame(b.id) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO f FROM jumia_stock_private.source_frame WHERE batch_id=b.id;
  IF NOT FOUND OR jsonb_array_length(f.wire_products)<>1
    OR (f.wire_products#>>'{0,mappingId}') COLLATE "C" IS DISTINCT FROM p_mapping::text
    OR (f.wire_products#>>'{0,sellerSku}') COLLATE "C" IS DISTINCT FROM i.seller_sku
    OR (f.wire_products#>>'{0,id}') COLLATE "C" IS DISTINCT FROM i.product_sid::text THEN RETURN NULL; END IF;
  n:=jumia_operational_private.now_ms();
  IF n<(observation->>'observedAt')::bigint OR clock_timestamp()>=b.proof_until
    OR private.merchant_has_marketplace_sync_v1(b.merchant_id,clock_timestamp()) IS NOT TRUE THEN RETURN NULL; END IF;

  -- Do not return the source approval, original lookup, readSet, tuple
  -- stamps, provider witness, or any caller-provided wire payload.
  RETURN jsonb_build_object('state','new','batchId',b.id,'leaseId',b.lease_id,'proofId',b.proof_id,
    'authorityId',authority,'proofExpiresAt',floor(extract(epoch FROM b.proof_until)*1000)::bigint,
    'expiresAt',floor(extract(epoch FROM b.lease_until)*1000)::bigint,'mappings',f.wire_products,
    'scope',jsonb_build_object('environment',b.environment,'merchantId',b.merchant_id,'integrationId',b.integration_id,
      'shopId',b.shop_id,'marketplaceKey',b.marketplace_key,'connectionType',b.connection_type,
      'grantRevision',b.credential_revision::text));
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

-- Reject crossed accepted identities or a seal at/before the acceptance
-- millisecond, before 185000 can mint/recover a read lease.
CREATE FUNCTION jumia_stock_private.open_issued_feed_reconciliation(
  p_batch uuid,p_attempt uuid,p_feed uuid,p_mapping uuid,p_sku text,
  p_observation uuid,p_scope jsonb,p_expected_previous uuid
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE accepted_at timestamptz; observation jsonb;
BEGIN
  SELECT b.accepted_at INTO accepted_at FROM jumia_stock_private.batch b
    JOIN jumia_stock_private.target_issuance i ON i.batch_id=b.id AND i.lookup_id=b.proof_id
    JOIN jumia_stock_private.target_lookup t ON t.id=i.lookup_id
    WHERE b.id=p_batch AND b.state='accepted' AND b.attempt_id=p_attempt AND b.feed_id=p_feed
      AND i.mapping_id=p_mapping AND i.seller_sku=p_sku COLLATE "C" AND t.observation_id<>p_observation
    FOR UPDATE OF b NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- An integer-millisecond seal cannot prove ordering within the same
  -- millisecond. Keep the batch and authoritative seal locked through open.
  observation:=jumia_operational_private.read_observation(p_observation,p_scope);
  IF ((observation->>'observedAt')::bigint>floor(extract(epoch FROM accepted_at)*1000)) IS NOT TRUE
    THEN RETURN NULL; END IF;
  RETURN jumia_stock_private.open_feed_reconciliation(p_batch,p_observation,p_scope,p_expected_previous);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_stock_private.load_issued_stock_work(uuid,uuid,uuid,uuid,jsonb),
  jumia_stock_private.open_issued_feed_reconciliation(uuid,uuid,uuid,uuid,text,uuid,jsonb,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader,
    jumia_order_scheduler,jumia_preflight_worker,jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
