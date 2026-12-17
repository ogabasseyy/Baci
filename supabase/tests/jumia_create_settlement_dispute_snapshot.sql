\set ON_ERROR_STOP on
-- Opt-in standalone concurrency regression for a NEW empty, Unix-socket-only
-- disposable initdb cluster (requires the contrib dblink extension).
-- Do not run this fixture on the integrated replay DB or a shared cluster.
\if :{?jumia_create_snapshot_disposable}
\else
\set jumia_create_snapshot_disposable false
\endif
\if :jumia_create_snapshot_disposable
\else
DO $$ BEGIN RAISE EXCEPTION 'Settlement snapshot requires an explicitly opted-in empty disposable PostgreSQL cluster'; END $$;
\quit
\endif

-- Refuse before defining any fixture object. Check the whole cluster for
-- custom roles/databases and this database for normal (post-initdb) objects.
-- Enumerating OID-bearing catalogs also catches objects outside public, or
-- without a schema at all (for example publications and event triggers).
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
DO $empty_disposable$
DECLARE catalog_name text; has_user_objects boolean;
BEGIN
  IF inet_client_addr() IS NOT NULL OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>''
    OR current_setting('unix_socket_directories') !~ '^/[-/a-zA-Z0-9_.]+$'
    OR current_database()<>'postgres' OR session_user<>current_user
    OR NOT EXISTS (SELECT FROM pg_roles WHERE oid=10 AND rolname=current_user AND rolsuper)
    OR EXISTS (SELECT FROM pg_database WHERE datname NOT IN ('postgres','template0','template1'))
  THEN RAISE EXCEPTION 'Settlement snapshot requires the bootstrap role on a disposable Unix-socket-only initdb cluster'; END IF;
  IF EXISTS (SELECT FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','pg_toast','public','information_schema'))
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','authenticator',
      'jumia_preflight_worker','jumia_preflight_proof_writer','jumia_quota_reserver','jumia_credential_loader'))
  THEN RAISE EXCEPTION 'Settlement snapshot requires a pristine initdb database with no fixture roles or custom schemas'; END IF;
  -- FirstNormalObjectId in PostgreSQL: initdb catalog objects are below
  -- 16384; ordinary allocations at/above it indicate prior local setup.
  FOR catalog_name IN SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE c.relnamespace='pg_catalog'::regnamespace AND c.relkind='r' AND a.attname='oid'
      AND a.atttypid='oid'::regtype AND a.attnum>0 AND NOT a.attisdropped
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM pg_catalog.%I WHERE oid>=16384)',catalog_name) INTO has_user_objects;
    IF has_user_objects THEN RAISE EXCEPTION 'Settlement snapshot requires a pristine initdb database with no user-created objects'; END IF;
  END LOOP;
END $empty_disposable$;
COMMIT;

-- Minimal shapes for loading the actual receipt and checkpoint migrations.
-- Only the unrelated merchant/source authority lookup is stubbed below.
CREATE SCHEMA jumia_create_private;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE authenticator;
CREATE ROLE jumia_preflight_worker;
CREATE ROLE jumia_preflight_proof_writer;
CREATE ROLE jumia_quota_reserver;
CREATE ROLE jumia_credential_loader;
CREATE EXTENSION dblink WITH SCHEMA public;
CREATE TABLE jumia_create_private.attempt(attempt_id uuid PRIMARY KEY,feed_group_id uuid NOT NULL,frame jsonb NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),created_xid xid8 NOT NULL DEFAULT pg_current_xact_id());
CREATE TABLE jumia_create_private.feed_group(proof_id uuid NOT NULL);
CREATE TABLE jumia_create_private.feed_member(feed_group_id uuid,item_id uuid,seller_sku text,parent_sku text,variation text,ordinal int);
CREATE TABLE public.jumia_product_export_batch_feeds(id uuid PRIMARY KEY,feed_id text,attempt_token uuid NOT NULL,
  status text NOT NULL DEFAULT 'submission_unknown',updated_at timestamptz);
CREATE TABLE public.fixture_batch(id text PRIMARY KEY);
CREATE SCHEMA private;
CREATE FUNCTION private.merchant_has_marketplace_sync_v1(uuid,timestamptz) RETURNS boolean LANGUAGE sql AS 'SELECT true';

\ir ../migrations/20261217041000_jumia_create_receipt.sql
\ir ../migrations/20261217041001_jumia_create_settlement_checkpoint.sql
\ir ../migrations/20261217041004_jumia_create_receipt_observations.sql

ALTER FUNCTION jumia_create_private.lock_create_observation_scope(uuid) RENAME TO fixture_original_create_observation_scope;
CREATE FUNCTION jumia_create_private.lock_create_observation_scope(p_attempt uuid)
RETURNS timestamptz LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM 1 FROM jumia_create_private.attempt a JOIN public.fixture_batch b ON b.id=a.frame->>'batchId'
    WHERE a.attempt_id=p_attempt FOR UPDATE OF b NOWAIT;
  RETURN CASE WHEN FOUND THEN clock_timestamp()+interval '1 minute' END;
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END
$$;

-- A previous receipt is committed and ready; the second attempt is the
-- independent dispute witness. No provider, credentials or real R2 data.
INSERT INTO public.fixture_batch VALUES ('baseline');
INSERT INTO jumia_create_private.attempt(attempt_id,feed_group_id,frame) VALUES
  ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','{"batchId":"baseline"}'),
  ('22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','{"batchId":"baseline"}');
INSERT INTO jumia_create_private.create_receipt VALUES
  ('11111111-1111-4111-8111-111111111111','production','33333333-3333-4333-8333-333333333333',
   clock_timestamp(),clock_timestamp()+interval '9 minutes');
INSERT INTO jumia_create_private.create_settlement(attempt_id,lease_until)
  VALUES('11111111-1111-4111-8111-111111111111',clock_timestamp()+interval '2 minutes');
INSERT INTO public.jumia_product_export_batch_feeds VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111');

SET plpgsql.check_asserts=on;
DO $$
BEGIN
  ASSERT (jumia_create_private.lock_create_settlement('11111111-1111-4111-8111-111111111111')).attempt_id IS NOT NULL,
    'undisputed fixture must actually admit checkpoint work';
END $$;

SELECT public.dblink_connect('dispute_writer',format('host=%L port=%L dbname=%L',
  current_setting('unix_socket_directories'),current_setting('port'),current_database()));

\ir jumia_create_receipt_races.inc.sql

-- Deterministic barrier: when the reader enters lock acquisition, its SQL
-- statement already has a snapshot. The remote session acquires the same
-- production advisory key and commits the dispute before our local reader
-- acquires it. No sleeps, races to schedule clients, or replaced STABLE
-- dispute lookup. Both acquisitions execute the actual migration's helper.
ALTER FUNCTION jumia_create_private.lock_create_receipt_key(text,uuid) RENAME TO fixture_original_create_receipt_key;
CREATE FUNCTION jumia_create_private.lock_create_receipt_key(p_environment text,p_feed uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM public.dblink_exec('dispute_writer',format($sql$
    DO $writer$ BEGIN
      IF jumia_create_private.fixture_original_create_receipt_key(%L,%L) IS NOT TRUE THEN
        RAISE EXCEPTION 'test writer could not acquire the exact feed key';
      END IF;
      INSERT INTO jumia_create_private.create_receipt_conflict(environment,feed_id,attempt_id,observed_at)
      VALUES(%L,%L,'22222222-2222-4222-8222-222222222222',clock_timestamp());
    END $writer$;
  $sql$,p_environment,p_feed,p_environment,p_feed));
  RETURN jumia_create_private.fixture_original_create_receipt_key(p_environment,p_feed);
END $$;

DO $$
BEGIN
  ASSERT (jumia_create_private.lock_create_settlement('11111111-1111-4111-8111-111111111111')).attempt_id IS NULL,
    'checkpoint work must see a dispute committed during feed lock acquisition';
  ASSERT EXISTS (SELECT FROM jumia_create_private.create_receipt_conflict
    WHERE environment='production' AND feed_id='33333333-3333-4333-8333-333333333333'),
    'the second session committed the disputed feed';
END $$;
SELECT public.dblink_disconnect('dispute_writer');
