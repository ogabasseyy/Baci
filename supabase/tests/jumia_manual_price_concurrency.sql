-- Opt in on a NEW disposable replay DB only. This test commits synthetic R4
-- identity, enables the owner-only test seam, and commits one real R6 attempt.
-- Never register in the rollback-only SQL registry or run on a shared DB.
\if :{?jumia_manual_disposable}
\else
\set jumia_manual_disposable false
\endif
\if :jumia_manual_disposable
\else
DO $$ BEGIN RAISE EXCEPTION 'Manual update race requires an opted-in disposable replay database'; END $$;
\quit
\endif
\if :{?dblink_password}
\else
\set dblink_password postgres
\endif
DO $guard$ BEGIN
  IF session_user<>'supabase_admin' OR current_user<>session_user OR current_database()<>'postgres'
    OR current_setting('server_version_num')<>'170006'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=session_user AND rolsuper)
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='postgres' AND NOT rolsuper)
  THEN RAISE EXCEPTION 'Manual update race fixture identity mismatch'; END IF;
END $guard$;
SET plpgsql.check_asserts=on;
SET search_path=pg_catalog,public,extensions;
SELECT set_config('baci.r6_test_dblink_password', :'dblink_password', false) IS NOT NULL AS credential_configured;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
CREATE TEMP TABLE r6_race_prior_xid AS SELECT pg_current_xact_id() id;
CREATE TEMP TABLE r6_race_fixture(prepared jsonb, request_id uuid, merchant_id uuid, integration_id uuid, mapping_id uuid, user_id uuid);
BEGIN;
SET LOCAL synchronous_commit='on';
\ir jumia_create_claim_fixture.inc.sql
\ir jumia_create_settlement_attempt.inc.sql
CREATE OR REPLACE FUNCTION jumia_create_private.manual_price_dispatch_ready()
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$;
DO $seed$
DECLARE
  f pg_temp.create_fixture%ROWTYPE; a uuid:=gen_random_uuid(); frame jsonb; item uuid;
  pid uuid:=gen_random_uuid(); vid uuid:=gen_random_uuid(); m uuid;
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  frame:=pg_temp.settlement_prepare_attempt(a);
  PERFORM pg_temp.seed_settlement_attempt(frame,(SELECT id FROM pg_temp.r6_race_prior_xid));
  ASSERT jumia_create_private.record_create_receipt(frame,gen_random_uuid());
  SELECT id INTO STRICT item FROM public.jumia_product_export_batch_items WHERE batch_id=f.batch_id AND seller_sku='R4-1';
  UPDATE jumia_create_private.create_settlement SET checkpoint=jsonb_build_object('stage','catalog','rows',
    jsonb_build_array(jsonb_build_object('itemId',item,'kind','created','sellerSku','R4-1','productId',pid,'variationId',vid)))
    WHERE attempt_id=a;
  INSERT INTO public.jumia_product_mappings(product_id,variant_id,merchant_id,jumia_shop_id,jumia_sku,jumia_seller_sku,
    jumia_product_id,is_active,sync_status)
    VALUES(f.product_id,f.variant_id,f.merchant_id,f.shop_id::text,'R4-1','R4-1',pid::text,true,'synced') RETURNING id INTO m;
  INSERT INTO pg_temp.r6_race_fixture VALUES(NULL,NULL,f.merchant_id,f.integration_id,m,f.user_id);
END $seed$;
COMMIT;
-- Expire the short quota window spent during synthetic R3/R4 setup.
SELECT pg_sleep(1.3);
DO $race$
DECLARE
  f pg_temp.r6_race_fixture%ROWTYPE; conn text; claim text; enqueue text; disconnect text;
  first jsonb; second jsonb; next_request uuid; replay record; a_blocks_b boolean;
  a integer; b integer; issued uuid; receipt uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.r6_race_fixture;
  conn:=format('host=127.0.0.1 port=%s dbname=postgres user=supabase_admin connect_timeout=3 password=%s',
    current_setting('port'),chr(39)||replace(replace(current_setting('baci.r6_test_dblink_password'),
      chr(92),chr(92)||chr(92)),chr(39),chr(92)||chr(39))||chr(39));
  PERFORM dblink_connect('r6_worker_a',conn);
  PERFORM dblink_connect('r6_worker_b',conn);
  SELECT n INTO STRICT a FROM dblink('r6_worker_a','SELECT pg_backend_pid()') result(n integer);
  SELECT n INTO STRICT b FROM dblink('r6_worker_b','SELECT pg_backend_pid()') result(n integer);
  ASSERT a<>b AND a<>pg_backend_pid() AND b<>pg_backend_pid(),'Two independent backend sessions';
  disconnect:=format('UPDATE public.marketplace_integrations SET is_active=false WHERE id=%L',f.integration_id);
  enqueue:='SELECT request_id FROM public.create_jumia_product_update_request(%L,%L,%L,%L,''price'')';

  -- Competing keys overlap on the live integration. The loser cannot queue
  -- behind the first action once its transaction commits.
  PERFORM dblink_exec('r6_worker_a','SET ROLE authenticated');
  PERFORM dblink_exec('r6_worker_b','SET ROLE authenticated');
  PERFORM dblink_exec('r6_worker_a',format('SET request.jwt.claim.sub=%L',f.user_id));
  PERFORM dblink_exec('r6_worker_b',format('SET request.jwt.claim.sub=%L',f.user_id));
  PERFORM dblink_exec('r6_worker_a',format('SET request.jwt.claims=%L',
    jsonb_build_object('role','authenticated','sub',f.user_id)::text));
  PERFORM dblink_exec('r6_worker_b',format('SET request.jwt.claims=%L',
    jsonb_build_object('role','authenticated','sub',f.user_id)::text));
  PERFORM dblink_exec('r6_worker_a','BEGIN');
  SELECT request_id INTO STRICT f.request_id FROM dblink('r6_worker_a',
    format(enqueue,f.merchant_id,f.integration_id,f.mapping_id,'r6-intent-winner')) r(request_id uuid);
  ASSERT dblink_send_query('r6_worker_b',
    format(enqueue,f.merchant_id,f.integration_id,f.mapping_id,'r6-intent-loser'))=1;
  a_blocks_b:=false;
  FOR spin IN 1..35 LOOP
    IF a=ANY(pg_blocking_pids(b)) THEN a_blocks_b:=true; EXIT; END IF;
    PERFORM pg_sleep(0.005);
  END LOOP;
  ASSERT a_blocks_b,'Different-key enqueue actually overlapped first integration lock';
  PERFORM dblink_exec('r6_worker_a','COMMIT');
  ASSERT NOT EXISTS (SELECT FROM dblink_get_result('r6_worker_b',false) r(request_id uuid)),
    'Other key did not queue behind committed intent';
  ASSERT dblink_error_message('r6_worker_b') LIKE '%jumia_manual_update_one_remote_mutation%',
    'Overlapping action was rejected by exact remote-scope exclusion';
  PERFORM * FROM dblink_get_result('r6_worker_b',false) r(request_id uuid);
  PERFORM dblink_exec('r6_worker_a','RESET ROLE');
  PERFORM dblink_exec('r6_worker_b','RESET ROLE');
  f.prepared:=jumia_create_private.manual_price_preparation(f.request_id);
  ASSERT f.prepared IS NOT NULL;

  -- Disconnect already owns the integration lock: a competing worker
  -- cannot grant an attempt either before or after disconnect commits.
  PERFORM dblink_exec('r6_worker_a','BEGIN');
  PERFORM dblink_exec('r6_worker_a',disconnect);
  claim:=format($stmt$
    WITH instant AS MATERIALIZED (SELECT clock_timestamp() t)
    SELECT jumia_create_private.commit_manual_price_attempt(%L::jsonb,t,t+interval '225 milliseconds')
    FROM instant
  $stmt$,f.prepared::text);
  SELECT result INTO STRICT second FROM dblink('r6_worker_b',claim) x(result jsonb);
  ASSERT second->>'kind'='held','Disconnect-first keeps overlapping claim unsent';
  PERFORM dblink_exec('r6_worker_a','COMMIT');
  SELECT result INTO STRICT second FROM dblink('r6_worker_b',claim) x(result jsonb);
  ASSERT second->>'kind'='held' AND EXISTS (SELECT FROM public.jumia_product_update_requests
    WHERE id=f.request_id AND status='cancelled' AND attempt_token IS NULL),'Disconnect committed cancellation, never an attempt';

  -- A newly confirmed key can use the reconnected exact listing; the
  -- cancelled first key remains immutable.
  PERFORM dblink_exec('r6_worker_a',
    format('UPDATE public.marketplace_integrations SET is_active=true WHERE id=%L',f.integration_id));
  PERFORM dblink_exec('r6_worker_a','SET ROLE authenticated');
  SELECT * INTO STRICT replay FROM dblink('r6_worker_a',
    format('SELECT request_id,status,replayed FROM public.create_jumia_product_update_request(%L,%L,%L,%L,''price'')',
      f.merchant_id,f.integration_id,f.mapping_id,'r6-intent-winner')) r(request_id uuid,status text,replayed boolean);
  ASSERT replay.request_id=f.request_id AND replay.status='cancelled' AND replay.replayed;
  SELECT request_id INTO STRICT next_request FROM dblink('r6_worker_a',
    format(enqueue,f.merchant_id,f.integration_id,f.mapping_id,'r6-claim-first')) r(request_id uuid);
  PERFORM dblink_exec('r6_worker_a','RESET ROLE');
  ASSERT next_request<>f.request_id;
  f.request_id:=next_request;
  f.prepared:=jumia_create_private.manual_price_preparation(next_request);
  ASSERT f.prepared IS NOT NULL;

  -- Worker wins the claim first. A second worker sees held and a separately
  -- overlapping disconnect waits for the winning claim's integration lock.
  PERFORM dblink_exec('r6_worker_a','BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE');
  PERFORM dblink_exec('r6_worker_a','SET LOCAL synchronous_commit=on');
  claim:=format($stmt$
    WITH instant AS MATERIALIZED (SELECT clock_timestamp() t)
    SELECT jumia_create_private.commit_manual_price_attempt(%L::jsonb,t,t+interval '225 milliseconds')
    FROM instant
  $stmt$,f.prepared::text);
  SELECT result INTO STRICT first FROM dblink('r6_worker_a',claim) x(result jsonb);
  ASSERT first->>'kind'='provisional','Winner uses real SQL to reserve the one remote mutation';
  issued:=(first->>'attemptId')::uuid;
  SELECT result INTO STRICT second FROM dblink('r6_worker_b',claim) x(result jsonb);
  ASSERT second->>'kind'='held','Overlapping backend cannot claim while winner holds locks';
  PERFORM dblink_exec('r6_worker_b','SET statement_timeout=''3s''');
  ASSERT dblink_send_query('r6_worker_b',disconnect||' RETURNING is_active')=1;
  a_blocks_b:=false;
  FOR spin IN 1..35 LOOP
    IF a=ANY(pg_blocking_pids(b)) THEN a_blocks_b:=true; EXIT; END IF;
    PERFORM pg_sleep(0.005);
  END LOOP;
  ASSERT a_blocks_b,'Overlapping disconnect actually waited behind the winning attempt';
  PERFORM dblink_exec('r6_worker_a','COMMIT');
  ASSERT EXISTS (SELECT FROM dblink_get_result('r6_worker_b') r(is_active boolean) WHERE NOT is_active),
    'Disconnect commits after the claim';
  PERFORM * FROM dblink_get_result('r6_worker_b') r(is_active boolean);
  SELECT result INTO STRICT second FROM dblink('r6_worker_b',claim) x(result jsonb);
  ASSERT second->>'kind'='held','Committed unknown cannot be claimed again';
  ASSERT EXISTS (SELECT FROM public.jumia_product_update_requests WHERE id=f.request_id
    AND attempt_token=issued AND status='submission_unknown'),'Only original attempt remains';
  ASSERT jumia_create_private.record_manual_price_receipt(f.request_id,issued,receipt),
    'Actual prior COMMIT allows recording only the original receipt';
  PERFORM dblink_disconnect('r6_worker_a');
  PERFORM dblink_disconnect('r6_worker_b');
  UPDATE public.marketplace_integrations SET is_active=true WHERE id=f.integration_id;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
  PERFORM set_config('request.jwt.claim.sub',f.user_id::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_jumia_product_update_request(
      f.merchant_id,f.integration_id,f.mapping_id,'r6-second-action','price');
    RAISE assert_failure USING MESSAGE='A different key must not queue behind a processing feed';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RESET ROLE;
END $race$;
CREATE OR REPLACE FUNCTION jumia_create_private.manual_price_dispatch_ready()
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;
SELECT 'Two independent backends verified competing keys, both disconnect orderings, one attempt and original receipt' AS result;
