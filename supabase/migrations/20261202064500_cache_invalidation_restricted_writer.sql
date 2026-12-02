-- Dedicated least-privilege NOLOGIN group role for the cache-invalidation
-- drain worker (/api/cron/drain-cache-invalidations).
-- Grants EXECUTE only on the three cache-invalidation outbox RPCs with zero
-- direct table privileges, retiring service_role usage on this cron path.

DO $create_role$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'baci_cache_invalidation_writer'
  ) THEN
    CREATE ROLE baci_cache_invalidation_writer
      NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'baci_cache_invalidation_writer'
      AND (
        rolcanlogin
        OR rolsuper
        OR rolbypassrls
        OR rolcreaterole
        OR rolcreatedb
        OR rolreplication
      )
  ) THEN
    RAISE EXCEPTION
      'baci_cache_invalidation_writer must be a non-login least-privilege role';
  END IF;
END;
$create_role$;

DO $patch_rpcs$
DECLARE
  v_sig regprocedure;
  v_def text;
  v_old_guard constant text :=
    $$IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN$$;
  v_new_guard constant text :=
    $$IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles AS member_role
    JOIN pg_catalog.pg_auth_members AS membership
      ON membership.member = member_role.oid
    JOIN pg_catalog.pg_roles AS writer_role
      ON writer_role.oid = membership.roleid
    WHERE member_role.rolname = SESSION_USER
      AND NOT member_role.rolsuper
      AND writer_role.rolname = 'baci_cache_invalidation_writer'
  ) AND (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN$$;
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.claim_cache_invalidations(integer, text)'::regprocedure,
    'public.finish_cache_invalidation(uuid, text, text, bigint, uuid, boolean, text, integer)'::regprocedure,
    'public.has_cache_invalidation_dead_letters()'::regprocedure
  ] LOOP
    v_def := pg_catalog.pg_get_functiondef(v_sig);
    IF strpos(v_def, 'baci_cache_invalidation_writer') > 0 THEN
      CONTINUE;
    END IF;
    IF strpos(v_def, v_old_guard) = 0 THEN
      RAISE EXCEPTION 'Expected service_role guard not found in %', v_sig;
    END IF;
    EXECUTE replace(v_def, v_old_guard, v_new_guard);
  END LOOP;
END;
$patch_rpcs$;

GRANT USAGE ON SCHEMA public TO baci_cache_invalidation_writer;

REVOKE ALL ON FUNCTION public.claim_cache_invalidations(integer, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.finish_cache_invalidation(
  uuid, text, text, bigint, uuid, boolean, text, integer
) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.has_cache_invalidation_dead_letters()
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.claim_cache_invalidations(integer, text)
  TO baci_cache_invalidation_writer;
GRANT EXECUTE ON FUNCTION public.finish_cache_invalidation(
  uuid, text, text, bigint, uuid, boolean, text, integer
) TO baci_cache_invalidation_writer;
GRANT EXECUTE ON FUNCTION public.has_cache_invalidation_dead_letters()
  TO baci_cache_invalidation_writer;
