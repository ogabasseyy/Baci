DO $$
DECLARE
  v_worker_table_privs integer;
  v_worker_rpcs text[] := ARRAY[
    'public.ingest_quiz_edge_attempt_batch_v2(uuid,text,text,text,integer,integer,jsonb,integer,integer)',
    'public.record_quiz_edge_room_seal_v2(uuid,text,timestamp with time zone,text,integer,integer,text[],integer,text)',
    'public.get_quiz_edge_reconciliation_status_v2(uuid)',
    'public.score_quiz_edge_staged_batches_incremental_v2(uuid,integer)'
  ];
  v_worker_funcs integer;
  v_other_funcs integer;
  v_public_acl_funcs integer;
  v_hook_proc regprocedure;
  v_hook_def text;
BEGIN
  -- Role posture: NOLOGIN, NOINHERIT, NOSUPERUSER, NOBYPASSRLS
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles AS r
    WHERE r.rolname = 'quiz_edge_batch_worker'
      AND NOT r.rolcanlogin
      AND NOT r.rolinherit
      AND NOT r.rolsuper
      AND NOT r.rolcreatedb
      AND NOT r.rolcreaterole
      AND NOT r.rolreplication
      AND NOT r.rolbypassrls
  ) THEN
    RAISE EXCEPTION 'quiz_edge_batch_worker role posture invalid'
      USING ERRCODE = 'S1001';
  END IF;

  -- Zero direct table privileges across ALL public and private tables
  SELECT pg_catalog.count(*)::integer
  INTO v_worker_table_privs
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  CROSS JOIN pg_catalog.unnest(
    ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
  ) AS priv(name)
  WHERE n.nspname IN ('public', 'private')
    AND c.relkind IN ('r', 'p', 'v', 'm')
    AND pg_catalog.has_table_privilege('quiz_edge_batch_worker', c.oid, priv.name);

  IF v_worker_table_privs <> 0 THEN
    RAISE EXCEPTION 'quiz_edge_batch_worker holds % direct table privileges', v_worker_table_privs
      USING ERRCODE = 'S1002';
  END IF;

  -- Zero private schema USAGE
  IF pg_catalog.has_schema_privilege('quiz_edge_batch_worker', 'private', 'USAGE') THEN
    RAISE EXCEPTION 'quiz_edge_batch_worker must not hold USAGE on private schema'
      USING ERRCODE = 'S1003';
  END IF;

  -- Include each archive capability only after its owning migration is installed.
  IF pg_catalog.to_regclass('private.quiz_edge_archive_receipts') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.record_quiz_room_archive_v2(uuid,text,text,text,integer,text,text)');
  END IF;
  IF pg_catalog.to_regprocedure('private.quiz_edge_candidate_proof_v3(uuid,text,text[],integer,boolean,jsonb)') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.settle_quiz_edge_candidates_v3(uuid,text,text[],jsonb,integer,boolean,text)');
  END IF;
  IF pg_catalog.to_regclass('private.quiz_edge_exclusion_snapshots') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.read_quiz_edge_exclusions_v3(uuid,text,text,integer)');
  END IF;

  IF pg_catalog.to_regprocedure('public.activate_quiz_edge_archive_v3(uuid,text)') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.activate_quiz_edge_archive_v3(uuid,text)');
  END IF;
  IF pg_catalog.to_regprocedure('public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)');
  END IF;
  IF pg_catalog.to_regprocedure('public.seal_quiz_archive_activation_privacy_v3(uuid,text,integer)') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.seal_quiz_archive_activation_privacy_v3(uuid,text,integer)');
  END IF;
  IF pg_catalog.to_regprocedure('public.commit_quiz_archive_publication_v3(uuid,text,integer)') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.commit_quiz_archive_publication_v3(uuid,text,integer)');
  END IF;

  IF pg_catalog.to_regprocedure('public.read_quiz_edge_source_control_v2(uuid)') IS NOT NULL THEN
    v_worker_rpcs := pg_catalog.array_append(v_worker_rpcs,
      'public.read_quiz_edge_source_control_v2(uuid)');
  END IF;

  -- EXECUTE only on the narrow worker RPCs, with no other grants in public/private.
  SELECT pg_catalog.count(*)::integer
  INTO v_worker_funcs
  FROM pg_catalog.unnest(v_worker_rpcs) AS a(sig)
  WHERE pg_catalog.has_function_privilege(
    'quiz_edge_batch_worker', a.sig::pg_catalog.regprocedure, 'EXECUTE'
  );

  IF v_worker_funcs <> pg_catalog.cardinality(v_worker_rpcs) THEN
    RAISE EXCEPTION 'quiz_edge_batch_worker missing EXECUTE on one or more allowed RPCs (got %)', v_worker_funcs
      USING ERRCODE = 'S1004';
  END IF;

  SELECT pg_catalog.count(*)::integer
  INTO v_other_funcs
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  CROSS JOIN LATERAL pg_catalog.aclexplode(
    COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
  ) AS acl
  WHERE n.nspname IN ('public', 'private')
    AND p.prokind IN ('f', 'p')
    AND acl.grantee = 'quiz_edge_batch_worker'::regrole
    AND p.oid NOT IN (SELECT sig::pg_catalog.regprocedure::oid FROM pg_catalog.unnest(v_worker_rpcs) AS a(sig));

  IF v_other_funcs <> 0 THEN
    RAISE EXCEPTION 'quiz_edge_batch_worker holds direct ACL grants on % unexpected functions', v_other_funcs
      USING ERRCODE = 'S1005';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(ARRAY[
      'private.score_quiz_edge_batches_core_v2(uuid,integer)',
      'private.score_and_materialize_edge_quiz_event_v2(uuid,uuid)',
      'private.backfill_quiz_edge_canonical_answers_v2(uuid,integer)',
      'private.quiz_edge_reconciliation_snapshot_v2(uuid)',
      'private.quiz_edge_event_ready_for_publication_v2(uuid)',
      'private.materialize_quiz_event_results_v2(uuid)',
      'private.terminalize_quiz_event_attempts_v2(uuid,timestamp with time zone)',
      'private.start_quiz_attempt_v2_core(uuid,text,text,boolean,uuid,text,text,jsonb,uuid,boolean)',
      'public.check_in_quiz_event_v2(uuid,text,text,boolean,uuid,text,text,text,text,text,timestamp with time zone,boolean)',
      'public.process_due_quiz_deadlines_v2(boolean,boolean)',
      'public.finalize_due_test_quiz_events_v2()',
      'public.terminalize_due_live_quiz_events_v2()',
      'public.finalize_due_live_quiz_events_v2(boolean,boolean)'
    ]) AS fn(sig)
    WHERE pg_catalog.has_function_privilege(
      'quiz_edge_batch_worker', fn.sig::pg_catalog.regprocedure, 'EXECUTE'
    )
  ) THEN
    RAISE EXCEPTION 'quiz_edge_batch_worker must not execute internal/scoring/deadline/check-in RPCs'
      USING ERRCODE = 'S1005';
  END IF;

  -- anon, authenticated, service_role, PUBLIC must NOT execute the worker RPCs
  SELECT pg_catalog.count(*)::integer
  INTO v_public_acl_funcs
  FROM pg_catalog.unnest(v_worker_rpcs) AS a(sig)
  JOIN pg_catalog.pg_proc AS p ON p.oid = a.sig::pg_catalog.regprocedure
  WHERE pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
     OR pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) AS acl
       WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
     );

  IF v_public_acl_funcs <> 0 THEN
    RAISE EXCEPTION 'worker RPCs leaked EXECUTE to anon/authenticated/service_role/PUBLIC'
      USING ERRCODE = 'S1006';
  END IF;

  -- check_in_quiz_event_v2 callable by authenticated ONLY (not anon, not PUBLIC, not worker)
  IF NOT pg_catalog.has_function_privilege(
    'authenticated',
    'public.check_in_quiz_event_v2(uuid,text,text,boolean,uuid,text,text,text,text,text,timestamp with time zone,boolean)'::pg_catalog.regprocedure,
    'EXECUTE'
  ) OR pg_catalog.has_function_privilege(
    'anon',
    'public.check_in_quiz_event_v2(uuid,text,text,boolean,uuid,text,text,text,text,text,timestamp with time zone,boolean)'::pg_catalog.regprocedure,
    'EXECUTE'
  ) OR pg_catalog.has_function_privilege(
    'quiz_edge_batch_worker',
    'public.check_in_quiz_event_v2(uuid,text,text,boolean,uuid,text,text,text,text,text,timestamp with time zone,boolean)'::pg_catalog.regprocedure,
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'check_in_quiz_event_v2 grants mismatch'
      USING ERRCODE = 'S1007';
  END IF;

  -- Admissions RLS & column-level sensitivity guard
  IF NOT (
    SELECT relrowsecurity FROM pg_catalog.pg_class
    WHERE oid = 'public.quiz_event_admissions'::pg_catalog.regclass
  ) THEN
    RAISE EXCEPTION 'quiz_event_admissions RLS must be enabled' USING ERRCODE = 'S1008';
  END IF;

  IF pg_catalog.has_column_privilege('authenticated', 'public.quiz_event_admissions', 'device_hash', 'SELECT')
    OR pg_catalog.has_column_privilege('authenticated', 'public.quiz_event_admissions', 'normalized_email', 'SELECT')
    OR pg_catalog.has_table_privilege('anon', 'public.quiz_event_admissions', 'SELECT') THEN
    RAISE EXCEPTION 'quiz_event_admissions leaked sensitive columns or anon SELECT'
      USING ERRCODE = 'S1009';
  END IF;

  -- Normalized-email indexes exist (active partial + unfiltered legacy trigger index)
  IF pg_catalog.to_regclass('public.idx_customers_merchant_quiz_normalized_email') IS NULL
    OR pg_catalog.to_regclass('public.idx_customers_merchant_quiz_normalized_email_all') IS NULL THEN
    RAISE EXCEPTION 'normalized-email index missing'
      USING ERRCODE = 'S1010';
  END IF;

  -- Request-scope hook check when installed
  v_hook_proc := pg_catalog.to_regprocedure('public.enforce_gigl_tracking_worker_request_scope()');
  IF v_hook_proc IS NOT NULL THEN
    v_hook_def := pg_catalog.pg_get_functiondef(v_hook_proc);
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(v_worker_rpcs) AS a(sig)
      WHERE pg_catalog.strpos(v_hook_def, '/rpc/' || pg_catalog.split_part(
        pg_catalog.split_part(a.sig, '(', 1), '.', 2
      )) = 0
    ) THEN
      RAISE EXCEPTION 'PostgREST request scope hook missing quiz_edge_batch_worker allowlist'
        USING ERRCODE = 'S1011';
    END IF;
  END IF;
END
$$;
