-- A mapping ID identifies local work, not the provider mutation target.
-- Keep the same transaction/quota path and permissions across all generations.
BEGIN;
CREATE INDEX jumia_stock_member_sku ON jumia_stock_private.batch_member(seller_sku,batch_id);
CREATE INDEX jumia_stock_member_product ON jumia_stock_private.batch_member(product_id,batch_id);

CREATE OR REPLACE FUNCTION jumia_stock_private.claim_bound_attempt(
  p_batch uuid,p_lease uuid,p_proof uuid,p_jti uuid,p_issued numeric,p_expires numeric
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE expected bytea; target_environment text; target_shop uuid; lock_key bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  SELECT payload_sha256,environment,shop_id INTO expected,target_environment,target_shop FROM jumia_stock_private.batch
    WHERE id=p_batch AND lease_id=p_lease AND proof_id=p_proof AND state='new' FOR UPDATE NOWAIT;
  IF NOT FOUND OR jumia_stock_private.locked_frame_sha256(p_batch) IS DISTINCT FROM expected THEN RETURN NULL; END IF;

  -- Scope SKU identity to the real shop, not the current business client
  -- or integration. Conservatively hold a reused product SID across shops
  -- within the same provider environment: the mutation takes a SID.
  -- Take all distinct locks in deterministic order. A hash collision
  -- only defers a claimant; durable identity matching below is exact.
  FOR lock_key IN
    SELECT DISTINCT hashtextextended(k.identity,0)
    FROM jumia_stock_private.batch_member m
    CROSS JOIN LATERAL (VALUES
      ('jumia-stock/'||target_environment||'/'||m.mapping_id::text),
      ('jumia-stock-sku/'||target_environment||'/'||target_shop::text||'/'||m.seller_sku),
      ('jumia-stock-product/'||target_environment||'/'||m.product_id::text)
    ) k(identity)
    WHERE m.batch_id=p_batch ORDER BY 1
  LOOP
    IF NOT pg_try_advisory_xact_lock(lock_key) THEN RETURN NULL; END IF;
  END LOOP;
  IF EXISTS (
    SELECT FROM jumia_stock_private.batch_member prepared
    JOIN jumia_stock_private.batch_member earlier ON earlier.mapping_id=prepared.mapping_id
      OR earlier.product_id=prepared.product_id OR earlier.seller_sku=prepared.seller_sku
    JOIN jumia_stock_private.batch b ON b.id=earlier.batch_id
    WHERE prepared.batch_id=p_batch AND b.id<>p_batch AND b.environment=target_environment
      AND (earlier.mapping_id=prepared.mapping_id OR earlier.product_id=prepared.product_id OR b.shop_id=target_shop)
      AND b.state IN ('unknown','accepted')
      AND NOT EXISTS (SELECT FROM jumia_stock_private.settlement_receipt receipt
        WHERE receipt.batch_id=b.id AND receipt.attempt_id=b.attempt_id AND receipt.feed_id=b.feed_id)
  ) THEN RETURN NULL; END IF;
  RETURN jumia_stock_private.claim_attempt(p_batch,p_lease,p_proof,p_jti,p_issued,p_expires);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_stock_private.claim_bound_attempt(uuid,uuid,uuid,uuid,numeric,numeric)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
COMMIT;
