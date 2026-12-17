-- Included by the existing session-identity-scoped R4 settlement replay suite.
-- Use its previously committed checkpoint identity; all our new rows roll back.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL synchronous_commit='on';
SET LOCAL plpgsql.check_asserts=on;

\ir jumia_create_claim_fixture.inc.sql
\ir jumia_create_settlement_attempt.inc.sql

DO $test$
DECLARE
  frame jsonb; other_frame jsonb; prior xid8; merchant uuid; batch uuid; group_id uuid;
  feed uuid:=gen_random_uuid(); owner_id uuid; snapshot jsonb;
BEGIN
  ASSERT has_function_privilege('authenticated','public.read_jumia_export_protected_history(uuid,uuid,uuid[])','EXECUTE');
  ASSERT NOT has_function_privilege('anon','public.read_jumia_export_protected_history(uuid,uuid,uuid[])','EXECUTE');
  ASSERT NOT has_function_privilege('service_role','public.read_jumia_export_protected_history(uuid,uuid,uuid[])','EXECUTE');
  SELECT id INTO STRICT prior FROM pg_temp.settlement_prior_xid;
  frame:=pg_temp.settlement_prepare_attempt(gen_random_uuid());
  PERFORM pg_temp.seed_settlement_attempt(frame,prior);
  merchant:=(frame#>>'{scope,merchantId}')::uuid;
  batch:=(frame->>'batchId')::uuid;
  group_id:=(frame->>'feedGroupId')::uuid;
  SELECT m.user_id INTO STRICT owner_id FROM public.merchants m WHERE m.id=merchant;
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  ASSERT jumia_create_private.record_create_receipt(frame,feed);

  snapshot:=public.read_jumia_export_protected_history(merchant,batch,ARRAY[group_id]);
  ASSERT (snapshot->>'observedAt')::timestamptz=statement_timestamp();
  ASSERT snapshot-'observedAt'=jsonb_build_object('batchId',batch,'attempted',2,'receipted',2,
    'unresolved',2,'disputed',0,'disputes','[]'::jsonb), 'receipt proves acceptance but not settlement';

  other_frame:=pg_temp.seed_competing_settlement_attempt(frame,prior);
  ASSERT NOT jumia_create_private.record_create_receipt(other_frame,feed);
  snapshot:=public.read_jumia_export_protected_history(merchant,batch,ARRAY[group_id]);
  ASSERT snapshot-'observedAt'=jsonb_build_object('batchId',batch,'attempted',3,'receipted',0,
    'unresolved',3,'disputed',3,'disputes',jsonb_build_array(group_id)), 'late cross-attempt dispute hides acceptance';
  ASSERT (public.read_jumia_export_protected_history(merchant,batch,'{}'::uuid[])->'disputes')='[]'::jsonb,
    'batch totals do not depend on the requested feed page';
  ASSERT public.read_jumia_export_protected_history(gen_random_uuid(),batch,ARRAY[group_id]) IS NULL;
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  ASSERT public.read_jumia_export_protected_history(merchant,batch,ARRAY[group_id]) IS NULL;
END $test$;

ROLLBACK;
