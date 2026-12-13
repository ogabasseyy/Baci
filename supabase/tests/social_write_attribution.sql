BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.audit_logs'::regclass
    AND tgname='attribute_social_write' AND tgenabled='O') THEN
    RAISE EXCEPTION 'social audit trigger missing';
  END IF;
END $$;

CREATE TEMP TABLE social_log_fixture(action text, changes jsonb, merchant_id uuid) ON COMMIT DROP;
CREATE TRIGGER attribute_social_write BEFORE INSERT ON social_log_fixture
FOR EACH ROW WHEN (NEW.action = 'merchant_social_media_updated')
EXECUTE FUNCTION private.attribute_social_write();

DO $$
DECLARE
  first_row jsonb;
  second_row jsonb;
  tenant uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  rid uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('session_id',sid,'role','authenticated')::text,true);
  PERFORM set_config('request.headers', jsonb_build_object('x-baci-social-client','android:799',
    'x-baci-social-request',rid,'authorization','secret')::text,true);
  INSERT INTO social_log_fixture VALUES ('merchant_social_media_updated',
    '{"before":{"twitter":"old"},"after":{"twitter":"new"},"actor":{"role":"authenticated"}}',tenant)
    RETURNING changes INTO first_row;
  IF first_row #>> '{trace,reported_client}' IS DISTINCT FROM 'android:799'
    OR first_row #>> '{trace,request_id}' IS DISTINCT FROM rid::text
    OR first_row #>> '{trace,transaction_id}' IS DISTINCT FROM pg_current_xact_id()::text
    OR first_row #>> '{trace,session_hash}' IS NULL
    OR first_row #> '{trace,changed_platforms}' IS DISTINCT FROM '["twitter"]'::jsonb
    OR first_row #>> '{trace,db_role}' IS DISTINCT FROM 'authenticated'
    OR first_row #>> '{actor,role}' IS DISTINCT FROM 'authenticated'
    OR first_row #>> '{before,twitter}' IS DISTINCT FROM 'old'
    OR first_row #>> '{after,twitter}' IS DISTINCT FROM 'new'
    OR first_row::text LIKE '%'||sid::text||'%' OR first_row::text LIKE '%secret%' THEN
    RAISE EXCEPTION 'missing or unsafe trace';
  END IF;
  PERFORM set_config('request.headers','{"x-baci-social-client":"secret","x-baci-social-request":"invalid"}',true);
  INSERT INTO social_log_fixture VALUES ('merchant_social_media_updated','{}',tenant) RETURNING changes INTO second_row;
  IF second_row #>> '{trace,session_hash}' IS DISTINCT FROM first_row #>> '{trace,session_hash}'
    OR second_row #>> '{trace,reported_client}' IS DISTINCT FROM 'unknown'
    OR second_row #>> '{trace,request_id}' IS NOT NULL THEN RAISE EXCEPTION 'bad fallback'; END IF;
  INSERT INTO social_log_fixture VALUES ('merchant_social_media_updated','{}',gen_random_uuid()) RETURNING changes INTO second_row;
  IF second_row #>> '{trace,session_hash}' IS NOT DISTINCT FROM first_row #>> '{trace,session_hash}'
    THEN RAISE EXCEPTION 'cross-tenant fingerprint'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('session_id',gen_random_uuid(),'role','authenticated')::text,true);
  INSERT INTO social_log_fixture VALUES ('merchant_social_media_updated','{}',tenant) RETURNING changes INTO second_row;
  IF second_row #>> '{trace,session_hash}' IS NULL
    OR second_row #>> '{trace,session_hash}' IS NOT DISTINCT FROM first_row #>> '{trace,session_hash}'
    THEN RAISE EXCEPTION 'same merchant, distinct sessions must differ'; END IF;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO social_log_fixture VALUES ('merchant_social_media_updated','{}',tenant) RETURNING changes INTO second_row;
  IF second_row #>> '{trace,session_hash}' IS NOT NULL THEN RAISE EXCEPTION 'invented session'; END IF;
END $$;
ROLLBACK;
