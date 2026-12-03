-- Disposable stock reconciliation; only trusted test owner seeds scheduler state.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $$
DECLARE
  b uuid:=gen_random_uuid(); write_lease uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); expired_lease uuid:=gen_random_uuid();
  a uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); first uuid:=gen_random_uuid(); second uuid:=gen_random_uuid();
  first_product uuid:=gen_random_uuid(); second_product uuid:=gen_random_uuid();
  next_batch uuid:=gen_random_uuid(); next_lease uuid:=gen_random_uuid(); next_proof uuid:=gen_random_uuid();
  n bigint:=floor(extract(epoch FROM clock_timestamp()));
  payload bytea:=sha256(convert_to((SELECT jsonb_agg(jsonb_build_object('mappingId',id,
    'sellerSku',sku,'id',product,'stock',units) ORDER BY id)
    FROM (VALUES (first,' Écran-新 ',first_product,0),(second,'B',second_product,4)) fixture(id,sku,product,units))::text,'UTF8'));
  valid jsonb:=jsonb_build_array(
    jsonb_build_object('mappingId',first,'sellerSku',' Écran-新 ','productId',first_product,'stock',0,'outcome','applied'),
    jsonb_build_object('mappingId',second,'sellerSku','B','productId',second_product,'stock',4,'outcome','failed'));
  t timestamptz:=clock_timestamp();
  role_name text;
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.settle_feed(uuid,uuid,uuid,uuid,jsonb)') IS NOT NULL,
    'accepted feeds need one atomic stock settlement against exact durable member coverage';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','authenticator','service_role','jumia_quota_reserver'] LOOP
    ASSERT NOT has_function_privilege(role_name,'jumia_stock_private.settle_feed(uuid,uuid,uuid,uuid,jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_stock_private.claim_bound_attempt(uuid,uuid,uuid,uuid,numeric,numeric)','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.batch_member','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.reconciliation_lease','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.settlement_receipt','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
  VALUES(b,write_lease,gen_random_uuid(),t-interval '1 minute',t-interval '1 minute','staging',gen_random_uuid(),gen_random_uuid(),
    gen_random_uuid(),'jumia-ng','oauth',1,payload);
  INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
  VALUES(b,first,' Écran-新 ',first_product,0),(b,second,'B',second_product,4);
  UPDATE jumia_stock_private.batch SET state='accepted',attempt_id=a,quota_jti=gen_random_uuid(),
    attempted_at=t-interval '3 minutes',feed_id=f,accepted_at=t-interval '2 minutes' WHERE id=b;
  INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at) VALUES(b,write_lease,t+interval '1 minute');
  ASSERT jumia_stock_private.settle_feed(b,write_lease,a,f,valid) IS FALSE;
  UPDATE jumia_stock_private.reconciliation_lease SET is_current=false WHERE lease_id=write_lease;
  INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at) VALUES(b,expired_lease,t-interval '1 second');
  ASSERT jumia_stock_private.settle_feed(b,expired_lease,a,f,valid) IS FALSE,'expired reconciliation lease must hold';
  BEGIN
    UPDATE jumia_stock_private.reconciliation_lease SET expires_at=t+interval '1 minute' WHERE batch_id=b;
    ASSERT false,'a renewal must not reauthorize a worker holding the old lease ID';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE jumia_stock_private.reconciliation_lease SET is_current=false WHERE lease_id=expired_lease;
  BEGIN
    INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at)
      VALUES(b,expired_lease,t+interval '1 minute');
    ASSERT false,'retired lease identities cannot be reused';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at) VALUES(b,r,t+interval '1 minute');
  ASSERT jumia_stock_private.settle_feed(b,expired_lease,a,f,valid) IS FALSE,'a rotated lease must not admit its predecessor';
  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
    SELECT next_batch,next_lease,next_proof,t+interval '1 minute',t+interval '1 minute',environment,merchant_id,integration_id,
      shop_id,marketplace_key,connection_type,credential_revision,payload
    FROM jumia_stock_private.batch WHERE id=b;
  INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
    SELECT next_batch,mapping_id,seller_sku,product_id,stock FROM jumia_stock_private.batch_member WHERE batch_id=b;
  TRUNCATE jumia_quota_private.slots;
  ASSERT jumia_stock_private.claim_bound_attempt(next_batch,next_lease,next_proof,gen_random_uuid(),n,n+15) IS NULL,
    'fresh batch must not release mappings while their prior feed remains unresolved';
  BEGIN
    -- This is only lease-state DML, not the independent settlement writer.
    EXECUTE 'UPDATE jumia_stock_private.reconciliation_lease SET settled_at=$1 WHERE batch_id=$2' USING t,b;
    ASSERT jumia_stock_private.claim_bound_attempt(next_batch,next_lease,next_proof,gen_random_uuid(),n,n+15) IS NULL,
      'lease state cannot stamp a feed settlement or release stock';
    RAISE check_violation;
  EXCEPTION WHEN undefined_column OR check_violation THEN NULL;
  END;
  ASSERT (SELECT count(*)=0 FROM jumia_quota_private.slots);
  ASSERT jumia_stock_private.settle_feed(b,r,gen_random_uuid(),f,valid) IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,gen_random_uuid(),valid) IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,'[]') IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,jsonb_build_array(valid->0,valid->0)) IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,jsonb_set(valid,'{1,mappingId}',to_jsonb(gen_random_uuid()))) IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,jsonb_set(valid,'{1,outcome}','"unknown"')) IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,jsonb_set(valid,'{1,stock}','99')) IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,jsonb_set(valid,'{0,sellerSku}','"Écran-新"')) IS FALSE;
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,NULL) IS FALSE;
  BEGIN
    UPDATE jumia_stock_private.batch_member SET product_id=gen_random_uuid() WHERE batch_id=b AND mapping_id=first;
    ASSERT false,'claimed member identity must be immutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM jumia_stock_private.batch_member WHERE batch_id=b AND mapping_id=first;
    ASSERT false,'unresolved member must not be removable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE jumia_stock_private.batch_member SET outcome='applied' WHERE batch_id=b;
    ASSERT jumia_stock_private.claim_bound_attempt(next_batch,next_lease,next_proof,gen_random_uuid(),n,n+15) IS NULL,
      'member outcome without an atomic settlement stamp must not release claimed mappings';
    RAISE check_violation;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE jumia_stock_private.batch SET payload_sha256=sha256('unchecked replacement'::bytea) WHERE id=b;
    ASSERT false,'accepted payload digest must be immutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch_member WHERE batch_id=b AND outcome IS NOT NULL),
    'unverified feed results must not update any member';
  BEGIN
    ASSERT jumia_stock_private.settle_feed(b,r,a,f,valid);
    RAISE check_violation;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch_member WHERE batch_id=b AND outcome IS NOT NULL);
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.settlement_receipt WHERE batch_id=b);
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,valid), 'valid renewed reconciliation must not depend on expired send lease';
  UPDATE jumia_stock_private.reconciliation_lease SET is_current=false WHERE lease_id=r;
  INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at)
    VALUES(b,gen_random_uuid(),t+interval '1 minute');
  ASSERT EXISTS (SELECT FROM jumia_stock_private.settlement_receipt WHERE batch_id=b AND lease_id=r AND attempt_id=a AND feed_id=f),
    'receipt must remain authoritative across lease renewal';
  BEGIN
    DELETE FROM jumia_stock_private.settlement_receipt WHERE batch_id=b;
    ASSERT false,'settlement receipt must be append-only and survive any future lease change';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT (SELECT outcome='applied' FROM jumia_stock_private.batch_member WHERE batch_id=b AND mapping_id=first);
  ASSERT (SELECT outcome='failed' FROM jumia_stock_private.batch_member WHERE batch_id=b AND mapping_id=second);
  UPDATE jumia_stock_private.batch_member SET stock=23 WHERE batch_id=next_batch AND mapping_id=first;
  ASSERT jumia_stock_private.claim_bound_attempt(next_batch,next_lease,next_proof,gen_random_uuid(),n,n+15) IS NULL,
    'claim must bind the prepared payload digest before reserving quota';
  ASSERT (SELECT count(*)=0 FROM jumia_quota_private.slots);
  -- Model the future trusted retry selector preparing only the confirmed failed member.
  DELETE FROM jumia_stock_private.batch_member WHERE batch_id=next_batch AND mapping_id=first;
  UPDATE jumia_stock_private.batch SET payload_sha256=sha256(convert_to(jsonb_build_array(
    jsonb_build_object('mappingId',second,'sellerSku','B','id',second_product,'stock',4))::text,'UTF8'))
    WHERE id=next_batch;
  ASSERT jumia_stock_private.claim_bound_attempt(next_batch,next_lease,next_proof,gen_random_uuid(),n,n+15) IS NOT NULL;
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
  ASSERT jumia_stock_private.settle_feed(b,r,a,f,jsonb_set(valid,'{1,outcome}','"applied"')) IS FALSE,
    'known outcomes cannot be rewritten after a lost settlement response';
  ASSERT (SELECT outcome='failed' FROM jumia_stock_private.batch_member WHERE batch_id=b AND mapping_id=second);
END $$;
SELECT 'ok - Stock feed settlement is atomic, exact, renewed and immutable';
ROLLBACK;
