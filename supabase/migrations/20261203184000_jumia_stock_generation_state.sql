-- Dormant scheduling observation, not an issuer, claim or settlement writer.
-- Existing receipts have no recorded dispatch order. Do not backfill one.
BEGIN;
ALTER TABLE jumia_stock_private.dispatch_receipt ADD COLUMN dispatch_generation bigint
  CHECK (dispatch_generation>0) UNIQUE;
CREATE SEQUENCE jumia_stock_private.stock_dispatch_generation AS bigint NO CYCLE CACHE 1
  OWNED BY jumia_stock_private.dispatch_receipt.dispatch_generation;
REVOKE ALL ON SEQUENCE jumia_stock_private.stock_dispatch_generation
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
ALTER TABLE jumia_stock_private.dispatch_receipt ALTER COLUMN dispatch_generation
  SET DEFAULT nextval('jumia_stock_private.stock_dispatch_generation'::regclass);
-- The 182000 handoff inserts this immutable receipt while holding the 175000
-- target locks through commit. Sequence allocation, not wall time or UUID
-- order, establishes relative dispatch order for overlapping targets.

CREATE FUNCTION jumia_stock_private.read_stock_generation_state(p_batch uuid,p_authority uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  tenant uuid; b jumia_stock_private.batch%ROWTYPE; a jumia_stock_private.source_approval%ROWTYPE;
  f jumia_stock_private.source_frame%ROWTYPE; mapping_count integer; lock_key bigint;
  sampled timestamptz; finished timestamptz; wanted record; target jsonb;
  blocked boolean; unverified boolean; latest jsonb; last_applied jsonb;
  decision text; reason text; members jsonb:='[]';
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
  THEN RETURN NULL; END IF;
  SELECT merchant_id INTO tenant FROM jumia_stock_private.batch WHERE id=p_batch AND state='new';
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Same order as the dispatch handoff: merchant prevents inserted aliases;
  -- existing mappings are share-locked before source/authorization checks.
  PERFORM 1 FROM public.merchants WHERE id=tenant FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO b FROM jumia_stock_private.batch WHERE id=p_batch AND merchant_id=tenant AND state='new' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO a FROM jumia_stock_private.source_approval WHERE batch_id=b.id;
  sampled:=clock_timestamp();
  IF NOT FOUND OR sampled<a.observed_at OR sampled>=a.expires_at
    OR private.merchant_has_marketplace_sync_v1(tenant,sampled) IS NOT TRUE THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_product_mappings WHERE merchant_id=tenant ORDER BY id LIMIT 1001 FOR SHARE NOWAIT;
  GET DIAGNOSTICS mapping_count=ROW_COUNT;
  IF mapping_count>1000 OR EXISTS (SELECT FROM jumia_stock_private.batch_member WHERE batch_id=b.id)
    OR jumia_stock_private.recheck_source_frame(b.id) IS NOT TRUE THEN RETURN NULL; END IF;
  IF b.connection_type='self_authorization' THEN
    IF a.authorization_id IS DISTINCT FROM p_authority THEN RETURN NULL; END IF;
  ELSE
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

  -- Read only while holding the exact, sorted advisory identities used by
  -- claim_bound_attempt. The result never reserves quota or owns the target
  -- after the transaction ends. A later dispatch must reacquire/recheck.
  FOR lock_key IN
    SELECT DISTINCT hashtextextended(k.identity,0)
    FROM jsonb_array_elements(f.wire_products) AS w(item)
    CROSS JOIN LATERAL (VALUES
      ('jumia-stock/'||b.environment||'/'||(item->>'mappingId')),
      ('jumia-stock-sku/'||b.environment||'/'||b.shop_id::text||'/'||(item->>'sellerSku')),
      ('jumia-stock-product/'||b.environment||'/'||(item->>'id'))
    ) k(identity) ORDER BY 1
  LOOP
    IF NOT pg_try_advisory_xact_lock(lock_key) THEN RETURN NULL; END IF;
  END LOOP;

  FOR wanted IN
    SELECT (item->>'mappingId')::uuid AS mapping,(item->>'id')::uuid AS sid,
      item->>'sellerSku' AS sku,(item->>'stock')::integer AS quantity
    FROM jsonb_array_elements(f.wire_products) WITH ORDINALITY AS w(item,pos) ORDER BY pos
  LOOP
    SELECT item INTO STRICT target FROM jsonb_array_elements(a.targets) AS t(item)
      WHERE item->>'mappingId'=wanted.mapping::text;
    -- All evidence for this target is read in a single statement snapshot.
    -- Settlement can commit before or after it, never as a partial projection.
    WITH history AS MATERIALIZED (
      SELECT h.id AS batch_id,h.attempt_id,h.feed_id,h.proof_id,d.dispatch_generation,
        m.stock,m.outcome,coalesce(s.batch_id IS NOT NULL AND s.lease_id<>h.lease_id
          AND s.settled_at>=h.accepted_at AND s.settled_at<rl.expires_at,false) AS settled,
        coalesce(d.dispatch_generation IS NOT NULL AND ha.batch_id IS NOT NULL AND hf.batch_id IS NOT NULL
          AND d.authority_id=CASE WHEN h.connection_type='oauth' THEN ha.oauth_family_id ELSE ha.authorization_id END
          AND ROW(ha.lease_id,ha.proof_id,ha.environment,ha.merchant_id,ha.integration_id,ha.shop_id,
            ha.marketplace_key,ha.connection_type,ha.credential_revision) IS NOT DISTINCT FROM
            ROW(h.lease_id,h.proof_id,h.environment,h.merchant_id,h.integration_id,h.shop_id,
              h.marketplace_key,h.connection_type,h.credential_revision)
          AND hf.wire_products @> jsonb_build_array(jsonb_build_object(
            'mappingId',m.mapping_id,'sellerSku',m.seller_sku,'id',m.product_id,'stock',m.stock))
          AND h.payload_sha256=sha256(convert_to(hf.wire_products::text,'UTF8'))
          AND d.wire_sha256=(SELECT sha256(convert_to('{"products":['||string_agg(
            '{"sellerSku":'||to_json(item->>'sellerSku')::text||',"id":'||to_json(item->>'id')::text||
            ',"stock":'||(item->>'stock')||'}',',' ORDER BY pos)||']}','UTF8'))
            FROM jsonb_array_elements(hf.wire_products) WITH ORDINALITY AS w(item,pos)),false) AS governed,
        h.merchant_id=tenant AND h.shop_id=b.shop_id AND h.marketplace_key=b.marketplace_key
          AND m.mapping_id=wanted.mapping AND m.product_id=wanted.sid AND m.seller_sku=wanted.sku COLLATE "C"
          AND EXISTS (SELECT FROM jsonb_array_elements(ha.targets) AS t(item) WHERE item=target) AS exact_target
      FROM jumia_stock_private.batch_member m
      JOIN jumia_stock_private.batch h ON h.id=m.batch_id
      LEFT JOIN jumia_stock_private.dispatch_receipt d ON d.batch_id=h.id AND d.attempt_id=h.attempt_id
      LEFT JOIN jumia_stock_private.source_approval ha ON ha.batch_id=h.id
      LEFT JOIN jumia_stock_private.source_frame hf ON hf.batch_id=h.id
      LEFT JOIN jumia_stock_private.settlement_receipt s ON s.batch_id=h.id AND s.attempt_id=h.attempt_id AND s.feed_id=h.feed_id
      LEFT JOIN jumia_stock_private.reconciliation_lease rl ON rl.batch_id=s.batch_id AND rl.lease_id=s.lease_id
      WHERE h.environment=b.environment AND h.state IN ('unknown','accepted')
        AND (m.mapping_id=wanted.mapping OR m.product_id=wanted.sid OR
          (m.seller_sku=wanted.sku COLLATE "C" AND h.shop_id=b.shop_id))
    )
    SELECT
      EXISTS (SELECT FROM history WHERE NOT settled),
      EXISTS (SELECT FROM history WHERE settled AND (NOT governed OR outcome IS NULL)),
      (SELECT jsonb_build_object('outcome',outcome,'exactTarget',exact_target,'batchId',batch_id,'attemptId',attempt_id,
        'feedId',feed_id,'generation',dispatch_generation::text) FROM history
        WHERE settled AND governed AND outcome IS NOT NULL ORDER BY dispatch_generation DESC LIMIT 1),
      (SELECT jsonb_build_object('stock',stock,'batchId',batch_id,'attemptId',attempt_id,'feedId',feed_id,
        'proofId',proof_id,'generation',dispatch_generation::text) FROM history
        WHERE settled AND governed AND exact_target AND outcome='applied' ORDER BY dispatch_generation DESC LIMIT 1)
    INTO blocked,unverified,latest,last_applied;

    decision:='held';
    IF blocked THEN reason:='unresolved';
    ELSIF unverified THEN reason:='unverified_history';
    ELSIF latest IS NULL THEN reason:='missing_applied';
    ELSIF latest->'exactTarget' IS DISTINCT FROM 'true'::jsonb THEN reason:='different_target';
    ELSIF latest->>'outcome'='failed' THEN reason:='terminal_failed';
    ELSIF last_applied IS NULL THEN reason:='missing_applied';
    ELSIF (last_applied->>'stock')::integer=wanted.quantity THEN decision:='in_sync'; reason:='verified_equal';
    ELSE decision:='pending'; reason:='quantity_differs';
    END IF;
    members:=members||jsonb_build_array(jsonb_build_object('mappingId',wanted.mapping,'sellerSku',wanted.sku,
      'outboundSid',wanted.sid,'desiredStock',wanted.quantity,'decision',decision,'reason',reason,
      'lastVerifiedApplied',last_applied,
      'latestGovernedSettlement',CASE WHEN latest->'exactTarget'='true'::jsonb THEN latest-'exactTarget' END));
  END LOOP;

  finished:=clock_timestamp();
  IF finished<sampled OR finished>=a.expires_at
    OR private.merchant_has_marketplace_sync_v1(tenant,finished) IS NOT TRUE THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('batchId',b.id,'leaseId',b.lease_id,'proofId',b.proof_id,'environment',b.environment,
    'merchantId',tenant,'integrationId',b.integration_id,'shopId',b.shop_id,'authorityId',p_authority,
    'grantRevision',b.credential_revision::text,'frameSha256',encode(b.payload_sha256,'hex'),'members',members);
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_stock_private.read_stock_generation_state(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
COMMIT;
