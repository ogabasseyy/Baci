BEGIN;

CREATE TABLE jumia_pf.history_retry (
  batch_id uuid PRIMARY KEY REFERENCES jumia_pf.destination ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  item_ids uuid[] NOT NULL CHECK (cardinality(item_ids) BETWEEN 1 AND 2000)
);
ALTER TABLE jumia_pf.history_retry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_pf.history_retry FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_preflight_worker,jumia_preflight_proof_writer,jumia_quota_reserver,jumia_credential_loader;

-- One explicit retry of transport-exhausted GETs, not ambiguous or found
-- outcomes. Previously admitted queued checks may continue unchanged. Do not
-- reset sibling claims, deadlines or prior evidence, or reopen a found SKU.
CREATE FUNCTION public.retry_jumia_export_preflight(p_merchant_id uuid,p_batch_id uuid,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  actor uuid:=(SELECT auth.uid()); b public.jumia_product_export_batches; saved jumia_pf.history_retry;
  g uuid; ids uuid[]; t timestamptz; n integer;
BEGIN
  IF actor IS NULL OR p_request_id IS NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO b FROM public.jumia_product_export_batches x
    WHERE x.id=p_batch_id AND x.merchant_id=p_merchant_id AND x.total_items BETWEEN 1 AND 2000
      AND (EXISTS (SELECT FROM public.merchants m WHERE m.id=x.merchant_id AND m.user_id=actor)
        OR public.check_staff_permission(actor,x.merchant_id,'integrations','manage'));
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO saved FROM jumia_pf.history_retry WHERE batch_id=b.id;
  IF FOUND THEN RETURN CASE WHEN saved.request_id=p_request_id THEN
    jsonb_build_object('batchId',b.id,'requeued',cardinality(saved.item_ids)) ELSE NULL END; END IF;

  SELECT x.jumia_authorization_id INTO g FROM public.marketplace_integrations x
    WHERE x.id=b.integration_id AND x.merchant_id=b.merchant_id AND x.platform='jumia' AND x.is_active
      AND x.connection_method='self_authorization' AND x.shop_id=b.jumia_shop_id
      AND x.marketplace_key=b.business_client_code AND x.country_code='NG' FOR UPDATE NOWAIT;
  IF g IS NULL THEN RETURN NULL; END IF;
  SELECT x.* INTO b FROM public.jumia_product_export_batches x
    WHERE x.id=p_batch_id AND x.merchant_id=p_merchant_id FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO saved FROM jumia_pf.history_retry WHERE batch_id=b.id;
  IF FOUND THEN RETURN CASE WHEN saved.request_id=p_request_id THEN
    jsonb_build_object('batchId',b.id,'requeued',cardinality(saved.item_ids)) ELSE NULL END; END IF;
  IF b.status<>'preflight_blocked' OR b.country_code<>'NG' OR EXISTS (
    SELECT FROM public.jumia_product_export_batch_feeds f WHERE f.batch_id=b.id AND f.merchant_id=b.merchant_id
  ) THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.jumia_authorizations x WHERE x.id=g AND x.merchant_id=b.merchant_id
    AND x.token_expires_at>clock_timestamp() FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.destination d WHERE d.batch_id=b.id AND d.authorization_id=g
    AND d.acquired AND NOT d.invalidated FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.merchants x WHERE x.id=b.merchant_id FOR SHARE NOWAIT;
  PERFORM 1 FROM public.jumia_product_export_batch_items x WHERE x.batch_id=b.id AND x.merchant_id=b.merchant_id ORDER BY x.id FOR UPDATE NOWAIT;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>b.total_items THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_pf.reservation r WHERE r.batch_id=b.id AND r.merchant_id=b.merchant_id ORDER BY r.environment,r.shop,r.sku FOR UPDATE NOWAIT;
  t:=clock_timestamp();
  IF private.merchant_has_marketplace_sync_v1(b.merchant_id,t) IS NOT TRUE OR EXISTS (
    SELECT FROM public.jumia_product_export_batch_items i LEFT JOIN jumia_pf.reservation r
      ON r.item_id=i.id AND r.batch_id=b.id AND r.merchant_id=b.merchant_id
    WHERE i.batch_id=b.id AND i.merchant_id=b.merchant_id AND (
      i.submission_status<>'queued' OR i.batch_feed_id IS NOT NULL OR r.item_id IS NULL
      OR i.duplicate_check_status NOT IN ('queued','checking','failed','not_found')
      OR (i.duplicate_check_status='checking' AND (i.preflight_claim_deadline IS NULL OR i.preflight_claim_deadline>t))
      OR (i.duplicate_check_status<>'checking' AND (i.preflight_claim_token IS NOT NULL OR i.preflight_claim_deadline IS NOT NULL))
      OR (i.duplicate_check_status='failed' AND (r.failures<>5 OR r.started IS NULL
        OR r.started>t OR r.started<=t-interval '48 hours' OR r.completed IS NULL))
    )
  ) THEN RETURN NULL; END IF;

  SELECT array_agg(i.id ORDER BY i.id) INTO ids FROM public.jumia_product_export_batch_items i
    WHERE i.batch_id=b.id AND i.merchant_id=b.merchant_id AND i.duplicate_check_status='failed';
  IF ids IS NULL THEN RETURN NULL; END IF;
  INSERT INTO jumia_pf.history_retry VALUES(b.id,p_request_id,ids);
  UPDATE jumia_pf.reservation r SET failures=0,due=t,completed=NULL WHERE r.item_id=ANY(ids);
  UPDATE public.jumia_product_export_batch_items i SET duplicate_check_status='queued',
    preflight_claim_generation=preflight_claim_generation+1,updated_at=t WHERE i.id=ANY(ids);
  UPDATE public.jumia_product_export_batches x SET status='preflight',updated_at=t WHERE x.id=b.id;
  RETURN jsonb_build_object('batchId',b.id,'requeued',cardinality(ids));
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.retry_jumia_export_preflight(uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,
    jumia_preflight_proof_writer,jumia_quota_reserver,jumia_credential_loader;
GRANT EXECUTE ON FUNCTION public.retry_jumia_export_preflight(uuid,uuid,uuid) TO authenticated;
COMMENT ON FUNCTION public.retry_jumia_export_preflight(uuid,uuid,uuid) IS
  'Once per scoped batch, requeues only completed transport-exhausted duplicate read checks. Same request returns its original count. No feed or reservation release.';
COMMIT;
