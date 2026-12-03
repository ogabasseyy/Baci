-- Disposable replay only. All privileged fixtures roll back.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;
SELECT '1..1';
DO $$
DECLARE
  r text;
  t text;
BEGIN
  ASSERT to_regprocedure('public.reserve_jumia_request_slot()') IS NOT NULL,
    'shared reservation RPC missing';
  ASSERT pg_has_role('authenticator','jumia_quota_reserver','MEMBER');
  ASSERT pg_has_role('authenticator','jumia_quota_reserver','SET');
  ASSERT NOT pg_has_role('authenticator','jumia_quota_reserver','USAGE');
  ASSERT NOT has_function_privilege('authenticator','public.reserve_jumia_request_slot()','EXECUTE');
  ASSERT NOT (SELECT rolcanlogin FROM pg_roles WHERE rolname='jumia_quota_reserver');
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','jumia_credential_loader','jumia_quota_reserver']
  LOOP
    ASSERT has_function_privilege(r,'public.reserve_jumia_request_slot()','EXECUTE')
      = (r='jumia_quota_reserver'), r;
    ASSERT NOT has_schema_privilege(r,'jumia_quota_private','USAGE'), r;
    FOREACH t IN ARRAY ARRAY['bucket','slots'] LOOP
      ASSERT NOT has_table_privilege(r,'jumia_quota_private.'||t,
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), r;
    END LOOP;
  END LOOP;
  ASSERT NOT has_function_privilege('jumia_quota_reserver',
    'public.load_jumia_authorization_credentials(uuid,uuid)','EXECUTE');
  FOREACH t IN ARRAY ARRAY['jumia_product_export_batches','jumia_product_export_batch_items',
    'jumia_product_export_batch_feeds','jumia_authorizations'] LOOP
    ASSERT NOT has_table_privilege('jumia_quota_reserver','public.'||t,
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), t;
  END LOOP;
END $$;

CREATE FUNCTION pg_temp.check_slot(payload jsonb, expected boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE result jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims',payload::text,true);
  SET LOCAL ROLE jumia_quota_reserver;
  result := public.reserve_jumia_request_slot();
  RESET ROLE;
  ASSERT result IS NOT DISTINCT FROM jsonb_build_object('granted',expected),
    format('expected %s got %s',expected,result);
END $$;

DO $$
DECLARE
  n bigint := floor(extract(epoch FROM clock_timestamp()));
  token jsonb := jsonb_build_object('role','jumia_quota_reserver',
    'jumia_quota_context','server-quota-reserve','iat',n,'exp',n+15,'jti',gen_random_uuid());
  bad jsonb;
BEGIN
  TRUNCATE jumia_quota_private.slots;
  PERFORM set_config('request.jwt.claims','{broken',true);
  SET LOCAL ROLE jumia_quota_reserver;
  ASSERT public.reserve_jumia_request_slot() = '{"granted":false}'::jsonb;
  RESET ROLE;
  PERFORM pg_temp.check_slot('{}',false);
  PERFORM pg_temp.check_slot(token-'jumia_quota_context',false);
  PERFORM pg_temp.check_slot(token-'jti',false);
  PERFORM pg_temp.check_slot(token-'exp',false);
  PERFORM pg_temp.check_slot(token-'iat',false);
  FOREACH bad IN ARRAY ARRAY[
    '{"role":"authenticated"}'::jsonb,'{"jumia_quota_context":"other"}',
    '{"jumia_quota_context":[]}','{"jti":" "}','{"jti":123}','{"iat":"1"}',
    jsonb_build_object('exp',n+16),jsonb_build_object('iat',n+5),
    jsonb_build_object('iat',n-5,'exp',n-1),jsonb_build_object('exp',n+4.5)
  ] LOOP
    PERFORM pg_temp.check_slot(token||bad,false);
  END LOOP;
  ASSERT NOT EXISTS (SELECT FROM jumia_quota_private.slots);
  PERFORM pg_temp.check_slot(token,true);
  PERFORM pg_temp.check_slot(token,false);
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);

  TRUNCATE jumia_quota_private.slots;
  INSERT INTO jumia_quota_private.slots
    SELECT gen_random_uuid(),clock_timestamp()-interval '1100 ms' FROM generate_series(1,4);
  token := token||jsonb_build_object('jti',gen_random_uuid());
  PERFORM pg_temp.check_slot(token,false);
  UPDATE jumia_quota_private.slots SET admitted_at=clock_timestamp()-interval '1300 ms';
  PERFORM pg_temp.check_slot(token,true);

  TRUNCATE jumia_quota_private.slots;
  INSERT INTO jumia_quota_private.slots
    SELECT gen_random_uuid(),clock_timestamp()-interval '60100 ms' FROM generate_series(1,200);
  token := token||jsonb_build_object('jti',gen_random_uuid());
  PERFORM pg_temp.check_slot(token,false);
  ASSERT (SELECT count(*)=200 FROM jumia_quota_private.slots);
  UPDATE jumia_quota_private.slots SET admitted_at=clock_timestamp()-interval '61 seconds';
  PERFORM pg_temp.check_slot(token,true);
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
  UPDATE jumia_quota_private.bucket SET observed_at=clock_timestamp()+interval '1 hour';
  PERFORM pg_temp.check_slot(token||jsonb_build_object('jti',gen_random_uuid()),false);
  ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
END $$;
SELECT 'ok 1 - Jumia quota authority, claims, replay, padded rolling windows and regression';
ROLLBACK;
