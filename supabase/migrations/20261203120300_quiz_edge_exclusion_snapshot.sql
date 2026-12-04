BEGIN;
CREATE TABLE private.quiz_edge_exclusion_snapshots (
  event_id uuid PRIMARY KEY REFERENCES private.quiz_edge_event_manifests(event_id) ON DELETE CASCADE,
  publication_version text NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE TABLE private.quiz_edge_exclusion_items (
  event_id uuid NOT NULL REFERENCES private.quiz_edge_exclusion_snapshots(event_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('blockedAttempt','blockedCustomer','deletedCustomer','suppressedAttempt')),
  subject uuid NOT NULL,
  page_key text COLLATE "C" GENERATED ALWAYS AS (kind || ':' || subject::text) STORED,
  PRIMARY KEY(event_id,page_key)
);
ALTER TABLE private.quiz_edge_exclusion_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.quiz_edge_exclusion_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.quiz_edge_exclusion_snapshots,private.quiz_edge_exclusion_items FROM PUBLIC,anon,authenticated,service_role,quiz_edge_batch_worker;

CREATE FUNCTION public.read_quiz_edge_exclusions_v3(p_event_id uuid,p_publication_version text,p_after_key text,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.quiz_events; m private.quiz_edge_event_manifests; frozen_version text; result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 OR p_publication_version IS NULL
    OR p_publication_version !~ '^[0-9a-f]{64}$' THEN RAISE invalid_parameter_value; END IF;

  SELECT publication_version INTO frozen_version FROM private.quiz_edge_exclusion_snapshots WHERE event_id=p_event_id;
  IF NOT FOUND THEN
    -- Serialize the first page with competing initial reads, cancellation and settlement.
    SELECT * INTO STRICT e FROM public.quiz_events WHERE id=p_event_id FOR UPDATE;
    SELECT * INTO STRICT m FROM private.quiz_edge_event_manifests WHERE event_id=p_event_id;
    IF m.admission_settlement_version<>'v2_edge_manifest' OR e.backend_mode<>'edge_rooms' THEN
      RAISE EXCEPTION 'invalid settlement pin'; END IF;
    SELECT publication_version INTO frozen_version FROM private.quiz_edge_exclusion_snapshots WHERE event_id=p_event_id;
    IF NOT FOUND THEN
      IF p_after_key IS NOT NULL THEN RAISE invalid_parameter_value; END IF;
      PERFORM private.assert_quiz_edge_sealed_version_v3(e,m,p_publication_version,e.status='cancelled');
      INSERT INTO private.quiz_edge_exclusion_snapshots(event_id,publication_version) VALUES(e.id,p_publication_version);
      frozen_version:=p_publication_version;
      -- A single statement takes one MVCC snapshot across all moderation and deletion sources.
      -- Edge-only attempts are also filtered against their own authenticated room archive flags.
      INSERT INTO private.quiz_edge_exclusion_items(event_id,kind,subject)
      SELECT e.id,'blockedAttempt',a.id FROM public.quiz_attempts a WHERE a.event_id=e.id
        AND (a.status='disqualified' OR EXISTS(SELECT 1 FROM public.quiz_attempt_signal_flags flag
          WHERE flag.attempt_id=a.id AND flag.severity='block'))
      UNION ALL
      SELECT e.id,'blockedCustomer',a.customer_id FROM public.quiz_event_admissions a
        WHERE a.event_id=e.id AND a.status<>'admitted' AND a.customer_id IS NOT NULL
      UNION ALL
      SELECT e.id,'blockedCustomer',c.id FROM public.customers c JOIN auth.users u ON u.id=c.user_id
        WHERE c.merchant_id=e.merchant_id AND u.banned_until>statement_timestamp()
      UNION ALL
      SELECT e.id,'deletedCustomer',t.customer_id FROM public.quiz_deleted_customer_tombstones t WHERE t.merchant_id=e.merchant_id
      UNION ALL
      SELECT e.id,'deletedCustomer',c.id FROM public.customers c WHERE c.merchant_id=e.merchant_id AND c.deleted_at IS NOT NULL
      UNION ALL
      SELECT e.id,'suppressedAttempt',s.attempt_id FROM public.quiz_leaderboard_identity_suppressions s WHERE s.event_id=e.id
      ON CONFLICT(event_id,page_key) DO NOTHING;
    END IF;
  END IF;
  IF frozen_version IS DISTINCT FROM p_publication_version THEN RAISE EXCEPTION 'conflicting eligibility snapshot version'; END IF;
  IF p_after_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM private.quiz_edge_exclusion_items
    WHERE event_id=p_event_id AND page_key=p_after_key) THEN RAISE invalid_parameter_value; END IF;
  WITH candidate_window AS MATERIALIZED (
    SELECT page_key,kind,subject FROM private.quiz_edge_exclusion_items WHERE event_id=p_event_id
      AND page_key>coalesce(p_after_key,'') ORDER BY page_key LIMIT p_limit+1
  ), page AS (SELECT * FROM candidate_window ORDER BY page_key LIMIT p_limit)
  SELECT jsonb_build_object(
    'blockedAttemptIds',coalesce(jsonb_agg(subject ORDER BY page_key) FILTER(WHERE kind='blockedAttempt'),'[]'::jsonb),
    'blockedCustomerIds',coalesce(jsonb_agg(subject ORDER BY page_key) FILTER(WHERE kind='blockedCustomer'),'[]'::jsonb),
    'deletedCustomerIds',coalesce(jsonb_agg(subject ORDER BY page_key) FILTER(WHERE kind='deletedCustomer'),'[]'::jsonb),
    'suppressedAttemptIds',coalesce(jsonb_agg(subject ORDER BY page_key) FILTER(WHERE kind='suppressedAttempt'),'[]'::jsonb),
    'nextCursor',CASE WHEN (SELECT count(*) FROM candidate_window)>p_limit THEN max(page_key) END)
  INTO result FROM page;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.read_quiz_edge_exclusions_v3(uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_quiz_edge_exclusions_v3(uuid,text,text,integer) TO quiz_edge_batch_worker;
NOTIFY pgrst,'reload schema';
COMMIT;
