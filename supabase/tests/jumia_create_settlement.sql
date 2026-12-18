-- Runs only on the disposable replay DB. Exercise real R2/R3 acceptance and
-- a real pre-COMMIT refusal. Positive settlement seeds a historical attempt
-- using this session's earlier committed temp-table transaction ID. No
-- persistent fixture rows commit; the dedicated script tests a real COMMIT.
CREATE TEMP TABLE settlement_prior_xid AS SELECT pg_current_xact_id() AS id;
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit='on';

DO $contract$
BEGIN
  ASSERT to_regprocedure('jumia_create_private.record_create_receipt(jsonb,uuid)') IS NOT NULL,
    'R4 must durably bind an exact original create receipt';
  ASSERT to_regprocedure('jumia_create_private.reserve_create_settlement_read(jsonb,jsonb)') IS NOT NULL,
    'R4 must reserve exactly one quota-charged read for the current checkpoint';
  ASSERT to_regprocedure('jumia_create_private.complete_create_settlement_read(jsonb,jsonb,jsonb)') IS NOT NULL,
    'R4 must recheck the reservation and proof before projecting R2 outcomes';
END $contract$;

\ir jumia_create_claim_fixture.inc.sql

\ir jumia_create_settlement_attempt.inc.sql

DO $settle$
DECLARE
  f pg_temp.create_fixture%ROWTYPE; frame jsonb; initial jsonb; reserved jsonb; work jsonb;
  feed uuid:=gen_random_uuid(); attempt uuid:=gen_random_uuid(); grp uuid; actor text; qty integer;
  wrong_feed uuid:=gen_random_uuid(); successful uuid; rejected uuid; row1 jsonb; row2 jsonb;
  product_id uuid:=gen_random_uuid(); variation_id uuid:=gen_random_uuid();
  reading jsonb; evidence jsonb; checkpoint jsonb; retry_work jsonb; t numeric;
  alternate_work jsonb; alternate_next jsonb; alternate_evidence jsonb; other_pending jsonb; created jsonb;
  catalog_observation jsonb; unrelated_product uuid:=gen_random_uuid(); unrelated_variant uuid:=gen_random_uuid();
  competing_frame jsonb; prior xid8;
  cursor_token constant text:=' continuation/+?=é ';
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  ASSERT (SELECT count(*)=4 AND bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='jumia_create_private' AND c.relname IN ('create_receipt','create_receipt_conflict',
      'create_receipt_observation','create_settlement')),
    'every private settlement table uses RLS';
  FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_preflight_worker',
    'jumia_preflight_proof_writer','jumia_quota_reserver','jumia_credential_loader'] LOOP
    ASSERT NOT has_function_privilege(actor,'jumia_create_private.record_create_receipt(jsonb,uuid)','EXECUTE')
      AND NOT has_function_privilege(actor,'jumia_create_private.reserve_create_settlement_read(jsonb,jsonb)','EXECUTE')
      AND NOT has_function_privilege(actor,'jumia_create_private.complete_create_settlement_read(jsonb,jsonb,jsonb)','EXECUTE'),
      actor||' cannot issue private storage receipts or observations';
    ASSERT NOT has_table_privilege(actor,'jumia_create_private.create_receipt','SELECT, INSERT, UPDATE, DELETE')
      AND NOT has_table_privilege(actor,'jumia_create_private.create_receipt_conflict','SELECT, INSERT, UPDATE, DELETE')
      AND NOT has_table_privilege(actor,'jumia_create_private.create_receipt_observation','SELECT, INSERT, UPDATE, DELETE')
      AND NOT has_table_privilege(actor,'jumia_create_private.create_settlement','SELECT, INSERT, UPDATE, DELETE'),
      actor||' cannot bypass the private CAS with direct table access';
  END LOOP;
  SELECT id INTO STRICT prior FROM pg_temp.settlement_prior_xid;
  frame:=pg_temp.settlement_prepare_attempt(attempt);
  grp:=(frame->>'feedGroupId')::uuid;
  ASSERT NOT jumia_create_private.record_create_receipt(frame,feed),'queued group cannot accept a receipt';
  PERFORM pg_temp.seed_settlement_attempt(frame,prior);
  ASSERT jumia_create_private.load_create_settlement(attempt) IS NULL,'unknown attempt cannot acquire a guessed feed';
  ASSERT NOT jumia_create_private.record_create_receipt(frame||jsonb_build_object('wireSha256',repeat('f',64)),feed),
    'even correct attempt ID cannot rebind original payload';
  ASSERT NOT jumia_create_private.record_create_receipt(frame||jsonb_build_object('attemptId',gen_random_uuid()),feed),
    'receipt cannot attach to another attempt';
  BEGIN
    competing_frame:=pg_temp.seed_competing_settlement_attempt(frame,prior);
    ASSERT jumia_create_private.record_create_receipt(competing_frame,wrong_feed),'bind the competing first observation';
    ASSERT NOT jumia_create_private.record_create_receipt(competing_frame,feed),'record a second, conflicting observed feed';
    ASSERT NOT jumia_create_private.record_create_receipt(frame,feed),'dispute must block a later attachment by another attempt';
    ASSERT jumia_create_private.load_create_settlement(attempt) IS NULL,'a disputed feed cannot become settleable';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  ASSERT jumia_create_private.record_create_receipt(frame,feed),'record the exact observed receipt';
  ASSERT jumia_create_private.record_create_receipt(frame,feed),'exact receipt retry is idempotent';
  initial:=jumia_create_private.load_create_settlement(attempt);
  ASSERT initial->>'feedId'=feed::text AND initial#>>'{checkpoint,revision}'='0'
    AND initial#>>'{items,0,sellerSku}'='R4-2' AND initial#>>'{items,1,sellerSku}'='R4-1',
    'load exact original ordered members, scope and receipt';
  BEGIN
    ASSERT NOT jumia_create_private.record_create_receipt(frame,wrong_feed),'different receipt is conflict, never replacement';
    ASSERT NOT jumia_create_private.record_create_receipt(frame,feed),'exact retry cannot erase a conflict hold';
    ASSERT jumia_create_private.load_create_settlement(attempt) IS NULL,'conflict freezes future evidence';
    ASSERT jumia_create_private.commit_create_attempt(frame) IS NULL,'conflict never reopens POST';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  reading:='{"kind":"feed"}';
  SELECT count(*) INTO qty FROM jumia_quota_private.slots;
  ASSERT jumia_create_private.reserve_create_settlement_read(initial||'{"generation":"999"}',reading) IS NULL,
    'stale generation cannot spend a slot';
  ASSERT jumia_create_private.reserve_create_settlement_read(initial,'{"kind":"catalog","sellerSku":"R4-2","cursor":null}') IS NULL,
    'request kind cannot skip missing exact feed evidence';
  ASSERT (SELECT count(*)=qty FROM jumia_quota_private.slots),'denials do not charge quota';
  BEGIN
    FOR n IN 1..3 LOOP
      t:=floor(extract(epoch FROM clock_timestamp()));
      ASSERT jumia_quota_private.take_slot(gen_random_uuid(),t,t+2),'fill real shared short quota';
    END LOOP;
    ASSERT jumia_create_private.reserve_create_settlement_read(initial,reading) IS NULL,'quota denial grants no read';
    ASSERT jumia_create_private.load_create_settlement(attempt)=initial,'quota denial consumes no revision or read budget';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  reserved:=jumia_create_private.reserve_create_settlement_read(initial,reading);
  work:=reserved->'work';
  ASSERT reserved->'read'=reading AND work#>>'{checkpoint,revision}'='1' AND work#>>'{checkpoint,spent}'='1',
    'reservation grants one exact feed read and advances revision and spent';
  ASSERT (SELECT count(*)=qty+1 FROM jumia_quota_private.slots),'shared quota charged exactly once';
  ASSERT jumia_create_private.reserve_create_settlement_read(initial,reading) IS NULL,'stale reserve cannot replay';
  ASSERT jumia_create_private.reserve_create_settlement_read(work,reading) IS NULL,'one in-flight read at a time';
  successful:=(work#>>'{items,0,itemId}')::uuid;
  rejected:=(work#>>'{items,1,itemId}')::uuid;
  row1:=jsonb_build_object('kind','pending','itemId',successful,'sellerSku','R4-2','feedProductId',NULL);
  row2:=jsonb_build_object('kind','rejected','itemId',rejected,'sellerSku','R4-1');
  evidence:=jsonb_build_object('kind','feed','feedId',feed,'feedType','ProductCreate','feedSource','API','status','COMPLETED',
    'total',2,'completed',1,'failed',1,'rows','[{"sellerSku":"R4-2","status":"COMPLETED","productId":null},
      {"sellerSku":"R4-1","status":"FAILED","productId":null}]'::jsonb);
  checkpoint:=jsonb_build_object('stage','catalog','revision',2,'spent',0,'tokens','[]'::jsonb,'candidate',NULL,
    'seenProductIds','[]'::jsonb,'seenVariationIds','[]'::jsonb,'witnesses','[]'::jsonb,
    'rows',jsonb_build_array(row1,row2));
  BEGIN
    competing_frame:=pg_temp.seed_competing_settlement_attempt(frame,prior);
    ASSERT jumia_create_private.record_create_receipt(competing_frame,wrong_feed),'bind the competing first observation';
    ASSERT NOT jumia_create_private.record_create_receipt(competing_frame,feed),'conflicting second observed feed is never accepted';
    ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence) IS NULL,
      'an already reserved read of the victim feed cannot complete after the dispute';
    ASSERT NOT jumia_create_private.record_create_receipt(frame,feed),'previously bound victim feed is now disputed';
    ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_items WHERE batch_feed_id=grp
      AND submission_status IN ('failed','completed')),'disputed outstanding read leaves R2 items held';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  ASSERT jumia_create_private.complete_create_settlement_read(initial,checkpoint,evidence) IS NULL,
    'an old revision cannot record observations';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,NULL) IS NULL,
    'caller-selected proof cannot promote a checkpoint';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence||jsonb_build_object('feedId',wrong_feed)) IS NULL,
    'wrong feed cannot settle either sibling';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,
    jsonb_set(evidence,'{rows,1}',evidence#>'{rows,0}')) IS NULL,'duplicate feed SKU cannot replace missing sibling';
  BEGIN
    -- Age the test reservation without sleeps or altering the live DB clock.
    UPDATE jumia_create_private.create_settlement SET read_started=clock_timestamp()-interval '2 seconds',
      read_until=clock_timestamp()-interval '1 second' WHERE attempt_id=attempt;
    ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence) IS NULL,
      'a valid response for an expired reservation cannot be committed';
    retry_work:=jumia_create_private.load_create_settlement(attempt);
    ASSERT retry_work->>'generation'='2' AND retry_work->'checkpoint'=work->'checkpoint',
      'lost acknowledgment fences prior generation but retains its spent read';
    ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence) IS NULL,
      'late observation cannot cross the replacement generation';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    UPDATE public.marketplace_integrations SET is_active=false WHERE id=f.integration_id;
    ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence) IS NULL,
      'live connection deactivation fences otherwise sufficient evidence';
    ASSERT jumia_create_private.load_create_settlement(attempt) IS NULL,'deactivated epoch cannot issue reads';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_items WHERE batch_feed_id=grp
    AND submission_status IN ('failed','completed')),'no terminal R2 outcome from incomplete feed evidence';

  catalog_observation:=jsonb_build_object('kind','catalog','nextToken',NULL,
    'productIds',jsonb_build_array(product_id,unrelated_product),'variationIds',jsonb_build_array(variation_id,unrelated_variant),
    'witnesses',jsonb_build_array(
      jsonb_build_object('productId',product_id,'variationId',variation_id,
        'sellerSkuSha256',encode(sha256(convert_to('R4-2','UTF8')),'hex')),
      jsonb_build_object('productId',unrelated_product,'variationId',unrelated_variant,
        'sellerSkuSha256',encode(sha256(convert_to('unrelated','UTF8')),'hex'))),
    'rows',jsonb_build_array(jsonb_build_object('shopId',f.shop_id,'sellerSku','R4-2','parentSku','R4-1','variation','Blue',
      'productId',product_id,'variationId',variation_id,'businessClientCode','NG-RETAIL','countryCode','NG')));
  created:=(row1-'feedProductId')||jsonb_build_object('kind','created','productId',product_id,'variationId',variation_id);
  BEGIN
    -- The last successful sibling can be held without erasing an earlier
    -- exhaustive readback, but cannot import an identity with that hold.
    other_pending:=row2||'{"kind":"pending","feedProductId":null}'::jsonb;
    alternate_evidence:=jsonb_set(evidence||'{"completed":2,"failed":0}'::jsonb,'{rows,1,status}','"COMPLETED"');
    alternate_next:=checkpoint||jsonb_build_object('rows',jsonb_build_array(row1,other_pending));
    ASSERT jumia_create_private.complete_create_settlement_read(work,alternate_next,alternate_evidence)->>'revision'='2',
      'exact fully accepted original feed starts independent readback';
    alternate_work:=jumia_create_private.reserve_create_settlement_read(jumia_create_private.load_create_settlement(attempt),
      '{"kind":"catalog","sellerSku":"R4-2","cursor":null}')->'work';
    alternate_next:=alternate_next||jsonb_build_object('revision',4,'witnesses',catalog_observation->'witnesses','rows',jsonb_build_array(
      row1||jsonb_build_object('kind','matched','productId',product_id,'variationId',variation_id),other_pending));
    ASSERT jumia_create_private.complete_create_settlement_read(alternate_work,alternate_next,catalog_observation)->>'revision'='4',
      'exact exhaustive sibling scan persists a match before processing remaining siblings';
    alternate_work:=jumia_create_private.reserve_create_settlement_read(jumia_create_private.load_create_settlement(attempt),
      '{"kind":"catalog","sellerSku":"R4-1","cursor":null}')->'work';
    alternate_next:=jsonb_build_object('stage','finished','revision',6,'rows',jsonb_build_array(created,
      (other_pending-'feedProductId')||jsonb_build_object('kind','created','productId',product_id,'variationId',gen_random_uuid())));
    ASSERT jumia_create_private.complete_create_settlement_read(alternate_work,alternate_next,NULL) IS NULL,
      'missing evidence cannot turn the current sibling into a successful identity';
    alternate_next:=jsonb_set(alternate_next,'{rows,1}',other_pending||'{"kind":"unresolved","reason":"catalog-invalid"}'::jsonb);
    ASSERT jumia_create_private.complete_create_settlement_read(alternate_work,alternate_next,NULL)->>'revision'='6',
      'holding the last sibling can finalize the prior independently proven match';
    ASSERT (SELECT submission_status='completed' FROM public.jumia_product_export_batch_items WHERE id=successful)
      AND (SELECT submission_status='submission_unknown' FROM public.jumia_product_export_batch_items WHERE id=rejected)
      AND (SELECT status='submission_unknown' FROM public.jumia_product_export_batch_feeds WHERE id=grp),
      'partial verified item projection preserves the unresolved sibling and group hold';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence)->>'revision'='2',
    'exact complete terminal feed records independent accepted and rejected siblings';
  ASSERT (SELECT submission_status='failed' FROM public.jumia_product_export_batch_items WHERE id=rejected),
    'explicitly rejected sibling need not await successful sibling readback';
  ASSERT (SELECT submission_status='submission_unknown' FROM public.jumia_product_export_batch_items WHERE id=successful),
    'feed acceptance is not catalog identity proof';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence) IS NULL,
    'completion is one-shot on exact reserved revision';

  reading:='{"kind":"catalog","sellerSku":"R4-2","cursor":null}';
  work:=jumia_create_private.reserve_create_settlement_read(jumia_create_private.load_create_settlement(attempt),reading)->'work';
  checkpoint:=jsonb_build_object('stage','finished','revision',4,'rows',jsonb_build_array(created,row2));
  evidence:=catalog_observation||jsonb_build_object('nextToken',cursor_token);
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence) IS NULL,
    'a nonterminal catalog page cannot prove absence of another match';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,jsonb_set(evidence,'{rows,0,countryCode}','"KE"')) IS NULL,
    'wrong country is not a catalog match';
  checkpoint:=(work->'checkpoint')||jsonb_build_object('revision',4,'tokens',jsonb_build_array(cursor_token),
    'candidate',jsonb_build_object('productId',product_id,'variationId',variation_id),
    'seenProductIds',evidence->'productIds','seenVariationIds',evidence->'variationIds','witnesses',evidence->'witnesses');
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence||'{"productIds":[]}'::jsonb) IS NULL,
    'candidate must appear in the exact current-page identity census';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence)->>'revision'='4',
    'a complete nonterminal observation retains exact opaque cursor and unprojected candidate';
  ASSERT (SELECT submission_status='submission_unknown' FROM public.jumia_product_export_batch_items WHERE id=successful),
    'nonterminal candidate cannot project completion';
  retry_work:=jumia_create_private.load_create_settlement(attempt);
  ASSERT jumia_create_private.reserve_create_settlement_read(retry_work,reading) IS NULL,'cannot skip exact opaque continuation';
  reading:=reading||jsonb_build_object('cursor',cursor_token);
  work:=jumia_create_private.reserve_create_settlement_read(retry_work,reading)->'work';
  checkpoint:=jsonb_build_object('stage','finished','revision',6,'rows',jsonb_build_array(created,row2));
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,evidence||'{"nextToken":null}'::jsonb) IS NULL,
    'duplicate exact match on a later page cannot validate the earlier candidate';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,jsonb_build_object(
    'kind','catalog','nextToken',NULL,'productIds',jsonb_build_array(unrelated_product),
    'variationIds',jsonb_build_array(unrelated_variant),'rows','[]'::jsonb,
    'witnesses',jsonb_build_array(evidence#>'{witnesses,1}'))) IS NULL,
    'inconsistent catalog page identities also block publication when the repeated row is an unrelated SKU';
  ASSERT jumia_create_private.complete_create_settlement_read(work,checkpoint,
    '{"kind":"catalog","nextToken":null,"rows":[],"productIds":[],"variationIds":[],"witnesses":[]}')->>'revision'='6',
    'complete exact readback settles existing original successful sibling';
  ASSERT (SELECT submission_status='completed' FROM public.jumia_product_export_batch_items WHERE id=successful),
    'R2 completed projection requires exhaustive exact matching readback';
  ASSERT (SELECT submission_status='failed' FROM public.jumia_product_export_batch_items WHERE id=rejected),
    'successful sibling cannot overwrite prior rejection';
  ASSERT (SELECT count(*)=3 FROM jumia_pf.reservation WHERE batch_id=f.batch_id),'holds remain intact for both groups';
  ASSERT jumia_create_private.commit_create_attempt(frame) IS NULL,'settlement never reopens original POST';
END $settle$;

-- Use a separate rollback-only fixture transaction for the actual refusal;
-- the settlement scenarios above cannot fabricate a historical xid here.
ROLLBACK;
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit='on';
\ir jumia_create_claim_fixture.inc.sql
\ir jumia_create_settlement_attempt.inc.sql
DO $needs_commit$
DECLARE frame jsonb; feed uuid:=gen_random_uuid();
BEGIN
  frame:=pg_temp.settlement_prepare_attempt(gen_random_uuid());
  ASSERT jumia_create_private.commit_create_attempt(frame)->>'status'='provisional','actual Task 41 admission is provisional';
  ASSERT NOT jumia_create_private.record_create_receipt(frame,feed),'uncommitted admission cannot acquire a receipt';
  ASSERT jumia_create_private.load_create_settlement((frame->>'attemptId')::uuid) IS NULL,'no settlement from provisional attempt';
END $needs_commit$;
ROLLBACK;
SET plpgsql.check_asserts=on;
\ir jumia_create_catalog_witnesses.inc.sql
\ir jumia_export_protected_history.inc.sql
\ir jumia_export_retry_preflight.inc.sql
