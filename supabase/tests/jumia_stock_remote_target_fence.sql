-- Synthetic database-owner fixtures only; no provider was called.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
CREATE FUNCTION pg_temp.prepared_stock(p_shop uuid,p_sku text,p_product uuid,p_connection text)
RETURNS TABLE(batch_id uuid,lease_id uuid,proof_id uuid) LANGUAGE plpgsql AS $$
DECLARE
  mapping uuid:=gen_random_uuid();
  t timestamptz:=clock_timestamp();
  frame bytea:=sha256(convert_to(jsonb_build_array(jsonb_build_object(
    'mappingId',mapping,'sellerSku',p_sku,'id',p_product,'stock',3))::text,'UTF8'));
BEGIN
  batch_id:=gen_random_uuid(); lease_id:=gen_random_uuid(); proof_id:=gen_random_uuid();
  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
  VALUES(batch_id,lease_id,proof_id,t+interval '1 minute',t+interval '1 minute','production',gen_random_uuid(),
    gen_random_uuid(),p_shop,'jumia-ng',p_connection,1,frame);
  INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
  VALUES(batch_id,mapping,p_sku,p_product,3);
  RETURN NEXT;
END $$;

DO $$
DECLARE
  shop uuid:=gen_random_uuid(); product uuid:=gen_random_uuid();
  a record; sku_conflict record; sid_conflict record; cross_shop_sid record; unrelated record;
  t bigint:=floor(extract(epoch FROM clock_timestamp()));
BEGIN
  TRUNCATE jumia_quota_private.slots;
  SELECT * INTO a FROM pg_temp.prepared_stock(shop,'sku-A',product,'oauth');
  ASSERT jumia_stock_private.claim_bound_attempt(a.batch_id,a.lease_id,a.proof_id,gen_random_uuid(),t,t+15) IS NOT NULL;
  -- The first request's response was lost: no accepted feed ID or settlement receipt.
  ASSERT (SELECT b.state='unknown' FROM jumia_stock_private.batch b WHERE id=a.batch_id);
  -- New integration, connection mode and mapping IDs must not release the same remote target.
  SELECT * INTO sku_conflict FROM pg_temp.prepared_stock(shop,'sku-A',gen_random_uuid(),'self_authorization');
  ASSERT jumia_stock_private.claim_bound_attempt(sku_conflict.batch_id,sku_conflict.lease_id,sku_conflict.proof_id,
    gen_random_uuid(),t,t+15) IS NULL, 'a remapped seller SKU cannot escape an unresolved attempt';
  SELECT * INTO sid_conflict FROM pg_temp.prepared_stock(shop,'sku-B',product,'self_authorization');
  ASSERT jumia_stock_private.claim_bound_attempt(sid_conflict.batch_id,sid_conflict.lease_id,sid_conflict.proof_id,
    gen_random_uuid(),t,t+15) IS NULL, 'a renamed product SID cannot escape an unresolved attempt';
  SELECT * INTO cross_shop_sid FROM pg_temp.prepared_stock(gen_random_uuid(),'sku-C',product,'self_authorization');
  ASSERT jumia_stock_private.claim_bound_attempt(cross_shop_sid.batch_id,cross_shop_sid.lease_id,cross_shop_sid.proof_id,
    gen_random_uuid(),t,t+15) IS NULL, 'a reused provider SID cannot escape by changing its claimed shop';
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
  SELECT * INTO unrelated FROM pg_temp.prepared_stock(gen_random_uuid(),'sku-A',gen_random_uuid(),'self_authorization');
  ASSERT jumia_stock_private.claim_bound_attempt(unrelated.batch_id,unrelated.lease_id,unrelated.proof_id,
    gen_random_uuid(),t,t+15) IS NOT NULL, 'another shop can use its own seller SKU';
  ASSERT (SELECT count(*)=2 FROM jumia_quota_private.slots);
END $$;
SELECT 'ok - Uncertain stock attempts hold remote targets across mapping, shop-connection and SKU changes';
ROLLBACK;
