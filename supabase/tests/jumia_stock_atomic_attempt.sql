-- Synthetic owner fixtures. No scheduler, credentials, provider, or live SQL.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
DO $$
DECLARE
  b uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); p uuid:=gen_random_uuid();
  other uuid:=gen_random_uuid(); feed uuid:=gen_random_uuid(); attempt uuid;
  second_batch uuid:=gen_random_uuid(); second_lease uuid:=gen_random_uuid(); second_proof uuid:=gen_random_uuid();
  second_attempt uuid;
  n bigint:=floor(extract(epoch FROM clock_timestamp()));
  deadline timestamptz:=clock_timestamp()+interval '30 seconds';
  r text;
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.claim_attempt(uuid,uuid,uuid,uuid,numeric,numeric)') IS NOT NULL,
    'stock must reserve shared quota with its durable first attempt in one transaction';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver','jumia_credential_loader'] LOOP
    ASSERT NOT has_schema_privilege(r,'jumia_stock_private','USAGE');
    ASSERT NOT has_table_privilege(r,'jumia_stock_private.batch','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_function_privilege(r,'jumia_stock_private.claim_attempt(uuid,uuid,uuid,uuid,numeric,numeric)','EXECUTE');
    ASSERT NOT has_function_privilege(r,'jumia_stock_private.record_acceptance(uuid,uuid,uuid,uuid)','EXECUTE');
  END LOOP;
  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
    VALUES(b,l,p,deadline,deadline,'staging',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'jumia-ng',
      'oauth',1,sha256('synthetic-products'::bytea));
  TRUNCATE jumia_quota_private.slots;
  FOR i IN 1..4 LOOP
    ASSERT jumia_quota_private.take_slot(gen_random_uuid(),n,n+15);
  END LOOP;
  ASSERT jumia_stock_private.claim_attempt(b,l,p,gen_random_uuid(),n,n+15) IS NULL;
  ASSERT (SELECT state='new' FROM jumia_stock_private.batch WHERE id=b),
    'quota denial must leave the batch unclaimed';

  TRUNCATE jumia_quota_private.slots;
  ASSERT jumia_stock_private.claim_attempt(b,other,p,gen_random_uuid(),n,n+15) IS NULL;
  ASSERT jumia_stock_private.claim_attempt(b,l,other,gen_random_uuid(),n,n+15) IS NULL;
  ASSERT (SELECT count(*)=0 FROM jumia_quota_private.slots);
  BEGIN
    ASSERT jumia_stock_private.claim_attempt(b,l,p,gen_random_uuid(),n,n+15) IS NOT NULL;
    ASSERT (SELECT state='unknown' FROM jumia_stock_private.batch WHERE id=b);
    ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
    RAISE check_violation;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT (SELECT state='new' FROM jumia_stock_private.batch WHERE id=b);
  ASSERT (SELECT count(*)=0 FROM jumia_quota_private.slots), 'rollback must not leave half a stock claim';

  attempt:=jumia_stock_private.claim_attempt(b,l,p,gen_random_uuid(),n,n+15);
  ASSERT attempt IS NOT NULL;
  ASSERT jumia_stock_private.claim_attempt(b,l,p,gen_random_uuid(),n,n+15) IS NULL,
    'losing the admission ACK must not release another attempt';
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
  ASSERT NOT jumia_stock_private.record_acceptance(b,other,attempt,feed);
  ASSERT NOT jumia_stock_private.record_acceptance(b,l,other,feed);
  ASSERT jumia_stock_private.record_acceptance(b,l,attempt,NULL) IS FALSE;
  ASSERT jumia_stock_private.record_acceptance(b,l,attempt,feed);
  ASSERT (SELECT state='accepted' AND feed_id=feed FROM jumia_stock_private.batch WHERE id=b);
  ASSERT NOT jumia_stock_private.record_acceptance(b,l,attempt,gen_random_uuid());
  ASSERT jumia_stock_private.claim_attempt(b,l,p,gen_random_uuid(),n,n+15) IS NULL;
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);

  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
    SELECT second_batch,second_lease,second_proof,lease_until,proof_until,environment,merchant_id,integration_id,
      shop_id,marketplace_key,connection_type,credential_revision,payload_sha256
    FROM jumia_stock_private.batch WHERE id=b;
  second_attempt:=jumia_stock_private.claim_attempt(second_batch,second_lease,second_proof,gen_random_uuid(),n,n+15);
  ASSERT second_attempt IS NOT NULL;
  ASSERT NOT jumia_stock_private.record_acceptance(second_batch,second_lease,second_attempt,feed),
    'an accepted feed must not be attributed to a second batch';
  ASSERT (SELECT state='unknown' AND feed_id IS NULL FROM jumia_stock_private.batch WHERE id=second_batch);
  -- Age only this synthetic fixture; no caller has this direct write.
  UPDATE jumia_stock_private.batch SET lease_until=attempted_at+interval '1 microsecond',
    proof_until=attempted_at+interval '1 microsecond' WHERE id=second_batch;
  ASSERT NOT jumia_stock_private.record_acceptance(second_batch,second_lease,second_attempt,gen_random_uuid()),
    'an expired lease must not settle a previous attempt';
  ASSERT (SELECT state='unknown' AND feed_id IS NULL FROM jumia_stock_private.batch WHERE id=second_batch);
END $$;
SELECT 'ok - Stock attempts and shared quota commit together, uncertain acknowledgement cannot resend';
ROLLBACK;
