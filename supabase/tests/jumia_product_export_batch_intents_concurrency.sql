-- Two independent backends race the same normalized intent key. The first
-- transaction stays open until the second is observed waiting on its lock.
\if :{?dblink_password}
\else
\set dblink_password postgres
\endif
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
\ir pgtap_public_execute.sql
SET search_path = public, extensions;
SELECT plan(23);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'dblink') THEN
    CREATE EXTENSION dblink;
    PERFORM pg_catalog.set_config('baci.jumia_r2_drop_dblink', 'true', false);
  ELSE
    PERFORM pg_catalog.set_config('baci.jumia_r2_drop_dblink', 'false', false);
  END IF;
END $$;
-- libpq keyword/value syntax requires escaping both quotes and backslashes.
CREATE FUNCTION pg_temp.jumia_conn_value(v text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT chr(39) || replace(replace(v, chr(92), chr(92)||chr(92)), chr(39), chr(92)||chr(39)) || chr(39);
$$;
SELECT pg_catalog.set_config('baci.jumia_r2_dblink_password', :'dblink_password', false) IS NOT NULL;
SELECT pg_catalog.set_config('baci.jumia_r2_socket_host', :'HOST', false) IS NOT NULL;
-- An exception may occur after just one connection opens. Do not mask the
-- original error by disconnecting a peer that was never established.
CREATE FUNCTION pg_temp.jumia_disconnect_open(VARIADIC names text[]) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  connection_name text;
BEGIN
  FOREACH connection_name IN ARRAY names LOOP
    IF connection_name = ANY(COALESCE(dblink_get_connections(), ARRAY[]::text[])) THEN
      PERFORM dblink_disconnect(connection_name);
    END IF;
  END LOOP;
END;
$$;
CREATE FUNCTION pg_temp.jumia_dblink_conn() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('host=%s port=%s dbname=%s user=%s password=%s',
    pg_temp.jumia_conn_value(COALESCE(host(inet_server_addr()), current_setting('baci.jumia_r2_socket_host'))),
    pg_temp.jumia_conn_value(current_setting('port')), pg_temp.jumia_conn_value(current_database()),
    pg_temp.jumia_conn_value(current_user), pg_temp.jumia_conn_value(current_setting('baci.jumia_r2_dblink_password')));
$$;

\ir jumia_product_export_batch_intents/concurrency-01-same-key-race.inc.sql
\ir jumia_product_export_batch_intents/concurrency-01a-verified-handoff-race.inc.sql
\ir jumia_product_export_batch_intents/concurrency-02-source-and-deactivation-races.inc.sql
\ir jumia_product_export_batch_intents/concurrency-03-variant-delete-lock-order.inc.sql
\ir jumia_product_export_batch_intents/concurrency-04-expiry-and-teardown.inc.sql
SELECT * FROM finish();

DO $$
BEGIN
  IF current_setting('baci.jumia_r2_drop_dblink') = 'true' THEN
    DROP EXTENSION dblink;
  END IF;
END $$;
