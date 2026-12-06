CREATE OR REPLACE FUNCTION public.cancel_jumia_product_export_batch(
  p_merchant_id uuid,
  p_batch_id uuid
)
RETURNS TABLE(batch_id uuid, status text, cancelled_items integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_batch public.jumia_product_export_batches%ROWTYPE;
  v_cancelled integer;
BEGIN
  IF v_user_id IS NULL OR p_merchant_id IS NULL OR p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to cancel Jumia batch' USING ERRCODE = '42501';
  END IF;
  SELECT batch.* INTO v_batch
  FROM public.jumia_product_export_batches AS batch
  WHERE batch.id = p_batch_id AND batch.merchant_id = p_merchant_id
    AND (EXISTS (SELECT 1 FROM public.merchants AS merchant
      WHERE merchant.id = p_merchant_id AND merchant.user_id = v_user_id)
      OR public.check_staff_permission(v_user_id, p_merchant_id, 'integrations', 'manage'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jumia batch not found' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.marketplace_integrations AS integration
    WHERE integration.id = v_batch.integration_id AND integration.merchant_id = p_merchant_id
    FOR UPDATE;
  SELECT batch.* INTO v_batch FROM public.jumia_product_export_batches AS batch
    WHERE batch.id = p_batch_id AND batch.merchant_id = p_merchant_id FOR UPDATE;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds AS feed
    WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id
    ORDER BY feed.id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
    WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id
      AND private.jumia_export_group_has_attempt_evidence(p_batch_id, p_merchant_id, feed.id)
  ) OR EXISTS (
    SELECT 1 FROM public.jumia_product_export_batch_items AS item
    WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
      AND item.submission_status NOT IN ('queued', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'Jumia batch has attempted or received feed evidence; use cancel-unsent' USING ERRCODE = '55000';
  END IF;
  UPDATE public.jumia_product_export_batch_feeds AS feed
    SET status = 'cancelled', attempt_token = NULL, claim_owner = NULL,
        claim_deadline = NULL, updated_at = statement_timestamp()
    WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id AND feed.status = 'queued'
      AND NOT private.jumia_export_group_has_attempt_evidence(p_batch_id, p_merchant_id, feed.id);
  UPDATE public.jumia_product_export_batch_items AS item
    SET submission_status = 'cancelled', preflight_claim_token = NULL,
        preflight_claim_deadline = NULL,
        preflight_claim_generation = preflight_claim_generation + 1,
        updated_at = statement_timestamp()
    WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
      AND item.submission_status = 'queued';
  SELECT count(*)::integer INTO v_cancelled
  FROM public.jumia_product_export_batch_items AS item
  WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
    AND item.submission_status = 'cancelled';
  UPDATE public.jumia_product_export_batches AS batch
    SET status = 'cancelled', cancelled_items = v_cancelled,
        updated_at = statement_timestamp()
    WHERE batch.id = p_batch_id AND batch.merchant_id = p_merchant_id
    RETURNING batch.status INTO v_batch.status;
  RETURN QUERY SELECT p_batch_id, v_batch.status, v_cancelled;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_jumia_product_export_batch(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cancel_unsent_jumia_product_export_batch_items(
  p_merchant_id uuid,
  p_batch_id uuid
)
RETURNS TABLE(batch_id uuid, status text, cancelled_items integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_batch public.jumia_product_export_batches%ROWTYPE;
  v_cancelled_total integer;
  v_has_attempted boolean;
  v_has_unknown boolean;
BEGIN
  IF v_user_id IS NULL OR p_merchant_id IS NULL OR p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Not authorized to cancel Jumia batch items' USING ERRCODE = '42501';
  END IF;
  SELECT batch.* INTO v_batch
  FROM public.jumia_product_export_batches AS batch
  WHERE batch.id = p_batch_id AND batch.merchant_id = p_merchant_id
    AND (EXISTS (SELECT 1 FROM public.merchants AS merchant
      WHERE merchant.id = p_merchant_id AND merchant.user_id = v_user_id)
      OR public.check_staff_permission(v_user_id, p_merchant_id, 'integrations', 'manage'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jumia batch not found' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.marketplace_integrations AS integration
    WHERE integration.id = v_batch.integration_id AND integration.merchant_id = p_merchant_id
    FOR UPDATE;
  SELECT batch.* INTO v_batch FROM public.jumia_product_export_batches AS batch
    WHERE batch.id = p_batch_id AND batch.merchant_id = p_merchant_id FOR UPDATE;
  PERFORM 1 FROM public.jumia_product_export_batch_feeds AS feed
    WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id
    ORDER BY feed.id FOR UPDATE;
  UPDATE public.jumia_product_export_batch_feeds AS feed
    SET status = 'cancelled', attempt_token = NULL, claim_owner = NULL,
        claim_deadline = NULL, updated_at = statement_timestamp()
    WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id AND feed.status = 'queued'
      AND NOT private.jumia_export_group_has_attempt_evidence(p_batch_id, p_merchant_id, feed.id);
  WITH cancelled_groups AS (
    SELECT feed.id FROM public.jumia_product_export_batch_feeds AS feed
    WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id AND feed.status = 'cancelled'
      AND NOT private.jumia_export_group_has_attempt_evidence(p_batch_id, p_merchant_id, feed.id)
  )
  UPDATE public.jumia_product_export_batch_items AS item
    SET submission_status = 'cancelled', preflight_claim_token = NULL,
        preflight_claim_deadline = NULL,
        preflight_claim_generation = preflight_claim_generation + 1,
        updated_at = statement_timestamp()
    WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
      AND (item.batch_feed_id IS NULL OR item.batch_feed_id IN (SELECT id FROM cancelled_groups))
      AND item.submission_status = 'queued';
  SELECT EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
    WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id
      AND private.jumia_export_group_has_attempt_evidence(p_batch_id, p_merchant_id, feed.id))
      OR EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items AS item
        WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
          AND item.batch_feed_id IS NULL
          AND item.submission_status NOT IN ('queued', 'cancelled')),
    EXISTS (SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
      WHERE feed.batch_id = p_batch_id AND feed.merchant_id = p_merchant_id
        AND feed.status = 'submission_unknown')
      OR EXISTS (SELECT 1 FROM public.jumia_product_export_batch_items AS item
        WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
          AND item.submission_status = 'submission_unknown')
    INTO v_has_attempted, v_has_unknown;
  SELECT count(*)::integer INTO v_cancelled_total
  FROM public.jumia_product_export_batch_items AS item
  WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
    AND item.submission_status = 'cancelled';
  UPDATE public.jumia_product_export_batches AS batch
    SET cancelled_items = v_cancelled_total,
        status = CASE
          WHEN v_has_unknown THEN 'submission_unknown'
          WHEN batch.status IN ('completed', 'failed') THEN batch.status
          WHEN v_has_attempted AND v_cancelled_total > 0 THEN 'partial'
          WHEN NOT v_has_attempted AND v_cancelled_total = batch.total_items THEN 'cancelled'
          WHEN NOT v_has_attempted AND NOT EXISTS (
            SELECT 1 FROM public.jumia_product_export_batch_items AS item
            WHERE item.batch_id = p_batch_id AND item.merchant_id = p_merchant_id
              AND item.submission_status <> 'cancelled'
          ) THEN 'cancelled'
          ELSE batch.status
        END,
        updated_at = statement_timestamp()
    WHERE batch.id = p_batch_id AND batch.merchant_id = p_merchant_id
    RETURNING batch.status INTO v_batch.status;
  RETURN QUERY SELECT p_batch_id, v_batch.status, v_cancelled_total;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_unsent_jumia_product_export_batch_items(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Disconnects may update marketplace_integrations directly. Fence all
-- definitely-unsent work in that transaction; reconnect never revives it.
CREATE OR REPLACE FUNCTION private.cancel_jumia_export_batches_on_deactivation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_batch public.jumia_product_export_batches%ROWTYPE;
  v_cancelled integer;
  v_has_attempted boolean;
  v_has_unknown boolean;
BEGIN
  IF OLD.is_active IS TRUE AND NEW.is_active IS FALSE AND NEW.platform = 'jumia' THEN
    -- The integration row is already locked by UPDATE; use integration ->
    -- batch -> feed ordering, as the protected cancellation RPCs do.
    FOR v_batch IN
      SELECT batch.*
      FROM public.jumia_product_export_batches AS batch
      WHERE batch.integration_id = NEW.id AND batch.merchant_id = NEW.merchant_id
        AND batch.status NOT IN ('completed', 'failed', 'cancelled')
      ORDER BY batch.id FOR UPDATE
    LOOP
      PERFORM 1 FROM public.jumia_product_export_batch_feeds AS feed
      WHERE feed.batch_id = v_batch.id AND feed.merchant_id = NEW.merchant_id
      ORDER BY feed.id FOR UPDATE;
      UPDATE public.jumia_product_export_batch_feeds AS feed
      SET status = 'cancelled', attempt_token = NULL, claim_owner = NULL,
          claim_deadline = NULL, updated_at = statement_timestamp()
      WHERE feed.batch_id = v_batch.id AND feed.merchant_id = NEW.merchant_id
        AND feed.status = 'queued'
        AND NOT private.jumia_export_group_has_attempt_evidence(v_batch.id, NEW.merchant_id, feed.id);
      UPDATE public.jumia_product_export_batch_items AS item
      SET submission_status = 'cancelled', preflight_claim_token = NULL,
          preflight_claim_deadline = NULL,
          preflight_claim_generation = preflight_claim_generation + 1,
          updated_at = statement_timestamp()
      WHERE item.batch_id = v_batch.id AND item.merchant_id = NEW.merchant_id
        AND item.submission_status = 'queued'
        AND (item.batch_feed_id IS NULL OR EXISTS (
          SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
          WHERE feed.id = item.batch_feed_id AND feed.batch_id = v_batch.id
            AND feed.merchant_id = NEW.merchant_id AND feed.status = 'cancelled'
            AND NOT private.jumia_export_group_has_attempt_evidence(v_batch.id, NEW.merchant_id, feed.id)
        ));
      SELECT count(*)::integer INTO v_cancelled
      FROM public.jumia_product_export_batch_items AS item
      WHERE item.batch_id = v_batch.id AND item.merchant_id = NEW.merchant_id
        AND item.submission_status = 'cancelled';
      SELECT EXISTS (
          SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
          WHERE feed.batch_id = v_batch.id AND feed.merchant_id = NEW.merchant_id
            AND private.jumia_export_group_has_attempt_evidence(v_batch.id, NEW.merchant_id, feed.id)
        ) OR EXISTS (
          SELECT 1 FROM public.jumia_product_export_batch_items AS item
          WHERE item.batch_id = v_batch.id AND item.merchant_id = NEW.merchant_id
            AND item.batch_feed_id IS NULL
            AND item.submission_status NOT IN ('queued', 'cancelled')
        ), EXISTS (
          SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
          WHERE feed.batch_id = v_batch.id AND feed.merchant_id = NEW.merchant_id
            AND feed.status = 'submission_unknown'
          UNION ALL
          SELECT 1 FROM public.jumia_product_export_batch_items AS item
          WHERE item.batch_id = v_batch.id AND item.merchant_id = NEW.merchant_id
            AND item.submission_status = 'submission_unknown'
        ) INTO v_has_attempted, v_has_unknown;
      UPDATE public.jumia_product_export_batches AS batch
      SET cancelled_items = v_cancelled,
          status = CASE
            WHEN v_has_unknown THEN 'submission_unknown'
            WHEN v_has_attempted AND v_cancelled > batch.cancelled_items THEN 'partial'
            WHEN NOT v_has_attempted AND v_cancelled = batch.total_items THEN 'cancelled'
            ELSE batch.status
          END,
          updated_at = statement_timestamp()
      WHERE batch.id = v_batch.id AND batch.merchant_id = NEW.merchant_id;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.cancel_jumia_export_batches_on_deactivation()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER jumia_export_batch_deactivation_fence
  AFTER UPDATE OF is_active ON public.marketplace_integrations
  FOR EACH ROW WHEN (OLD.is_active IS TRUE AND NEW.is_active IS FALSE)
  EXECUTE FUNCTION private.cancel_jumia_export_batches_on_deactivation();

-- Open only the reviewed RPCs and history projection once every guard is present.

-- PostgREST table access is also a public API; RLS restricts rows, not columns.
GRANT SELECT (merchant_id, id, status, total_items, cancelled_items, business_client_code,
  country_code, integration_id, created_at, updated_at) ON public.jumia_product_export_batches TO authenticated;
GRANT SELECT (merchant_id, batch_id, id, source_product_id, source_variant_id, batch_feed_id,
  submission_status, duplicate_check_status, created_at) ON public.jumia_product_export_batch_items TO authenticated;
GRANT SELECT (merchant_id, batch_id, id, feed_id, status, chunk_index, created_at)
  ON public.jumia_product_export_batch_feeds TO authenticated;

GRANT EXECUTE ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_jumia_product_export_batch(uuid, uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_unsent_jumia_product_export_batch_items(uuid, uuid)
  TO authenticated;

COMMENT ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb) IS
  'Stores an authorized, source-checked, idempotent Jumia export intent. Connection metadata is not provider evidence; runtime environment must be stamped and revalidated by a future worker before any remote operation. It never creates mappings or feeds and does not authorize provider submission.';
COMMENT ON FUNCTION public.cancel_jumia_product_export_batch(uuid, uuid) IS
  'Cancels a batch only when no receipt, attempt marker, non-unsent feed state, or attempted linked item exists; preserves evidence and fences every queued row.';
COMMENT ON FUNCTION public.cancel_unsent_jumia_product_export_batch_items(uuid, uuid) IS
  'Cancels only queued feed groups with no attempt evidence and preserves every attempted or unknown group.';

NOTIFY pgrst, 'reload schema';
