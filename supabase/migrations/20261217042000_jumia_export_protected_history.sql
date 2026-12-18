BEGIN;

-- Compute counts and disputes in one snapshot. Return neither attempt data,
-- provider payloads, nor the identity of the other side of a dispute.
CREATE FUNCTION public.read_jumia_export_protected_history(p_merchant_id uuid,p_batch_id uuid,p_feed_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH scope AS MATERIALIZED (
    SELECT b.id,b.merchant_id FROM public.jumia_product_export_batches b
    WHERE b.id=p_batch_id AND b.merchant_id=p_merchant_id AND b.total_items BETWEEN 1 AND 2000
      AND p_feed_ids IS NOT NULL AND cardinality(p_feed_ids)<=50
      AND (SELECT auth.uid()) IS NOT NULL
      AND (EXISTS (SELECT FROM public.merchants m WHERE m.id=b.merchant_id AND m.user_id=(SELECT auth.uid()))
        OR public.check_staff_permission((SELECT auth.uid()),b.merchant_id,'integrations','manage'))
  ), groups AS MATERIALIZED (
    SELECT f.id,
      a.attempt_id IS NOT NULL OR private.jumia_export_group_has_attempt_evidence(s.id,s.merchant_id,f.id) AS attempted,
      r.attempt_id IS NOT NULL AND f.attempt_token=a.attempt_id AND f.feed_id COLLATE "C"=r.feed_id::text AS attached,
      coalesce(jumia_create_private.create_receipt_is_disputed(a.attempt_id,r.environment,r.feed_id),false)
        OR EXISTS (SELECT FROM jumia_create_private.create_receipt_conflict c WHERE c.attempt_id=a.attempt_id)
        OR (r.attempt_id IS NULL AND EXISTS (
          SELECT FROM jumia_create_private.create_receipt_observation o WHERE o.attempt_id=a.attempt_id
            AND jumia_create_private.create_receipt_is_disputed(a.attempt_id,o.environment,o.feed_id))) AS disputed
    FROM scope s JOIN public.jumia_product_export_batch_feeds f ON f.batch_id=s.id AND f.merchant_id=s.merchant_id
    LEFT JOIN jumia_create_private.attempt a ON a.feed_group_id=f.id
    LEFT JOIN jumia_create_private.create_receipt r ON r.attempt_id=a.attempt_id
  ), items AS (
    SELECT coalesce(g.attempted,false) OR i.submission_status NOT IN ('queued','cancelled') AS attempted,
      coalesce(g.attached AND NOT g.disputed,false) AS receipted,
      coalesce(g.disputed,false) AS disputed,
      coalesce(g.attached AND NOT g.disputed,false) AND i.submission_status IN ('completed','failed') AS settled
    FROM scope s JOIN public.jumia_product_export_batch_items i ON i.batch_id=s.id AND i.merchant_id=s.merchant_id
    LEFT JOIN groups g ON g.id=i.batch_feed_id
  )
  SELECT jsonb_build_object('batchId',s.id,'observedAt',statement_timestamp(),'attempted',summary.attempted,'receipted',summary.receipted,
    'unresolved',summary.unresolved,'disputed',summary.disputed,'disputes',coalesce((
      SELECT jsonb_agg(g.id ORDER BY g.id) FROM groups g WHERE g.disputed AND g.id=ANY(p_feed_ids)
    ),'[]'::jsonb))
  FROM scope s CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE i.attempted) AS attempted,
      count(*) FILTER (WHERE i.receipted) AS receipted,
      count(*) FILTER (WHERE i.attempted AND NOT i.settled) AS unresolved,
      count(*) FILTER (WHERE i.disputed) AS disputed FROM items i
  ) summary
$$;

REVOKE ALL ON FUNCTION public.read_jumia_export_protected_history(uuid,uuid,uuid[])
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,
    jumia_preflight_proof_writer,jumia_quota_reserver,jumia_credential_loader;
GRANT EXECUTE ON FUNCTION public.read_jumia_export_protected_history(uuid,uuid,uuid[]) TO authenticated;
COMMENT ON FUNCTION public.read_jumia_export_protected_history(uuid,uuid,uuid[]) IS
  'Saved, actor-bound display summary. Disputed attempts are unresolved despite retained receipts or projections. Never grants dispatch, settlement, QC or visibility authority.';
COMMIT;
