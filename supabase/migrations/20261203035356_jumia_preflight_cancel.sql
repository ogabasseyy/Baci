-- R2 cancellation already fences the lease under the integration/batch/feed
-- locks. Release only its exact definitely-unsent owner, never by SKU alone.
CREATE FUNCTION jumia_pf.release_cancelled() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.preflight_claim_generation<=OLD.preflight_claim_generation
    OR NEW.preflight_claim_token IS NOT NULL OR NEW.preflight_claim_deadline IS NOT NULL
    OR OLD.batch_feed_id IS DISTINCT FROM NEW.batch_feed_id THEN RETURN NULL; END IF;
  IF OLD.batch_feed_id IS NOT NULL AND (
    private.jumia_export_group_has_attempt_evidence(OLD.batch_id,OLD.merchant_id,OLD.batch_feed_id)
    OR NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds
      WHERE id=OLD.batch_feed_id AND attempt_token IS NULL AND claim_owner IS NULL AND claim_deadline IS NULL)
  ) THEN RETURN NULL; END IF;
  DELETE FROM jumia_pf.reservation r USING jumia_pf.destination d,public.jumia_product_export_batches b
    WHERE b.id=OLD.batch_id AND d.batch_id=b.id AND r.environment=d.environment AND r.shop=b.jumia_shop_id
      AND r.item_id=OLD.id AND r.batch_id=b.id AND r.merchant_id=OLD.merchant_id AND r.sku=OLD.seller_sku;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION jumia_pf.release_cancelled() FROM PUBLIC,anon,authenticated,service_role,
  authenticator,jumia_preflight_worker,jumia_quota_reserver,jumia_credential_loader;
CREATE TRIGGER release_cancelled_preflight AFTER UPDATE OF submission_status
  ON public.jumia_product_export_batch_items FOR EACH ROW
  WHEN (OLD.submission_status='queued' AND NEW.submission_status='cancelled')
  EXECUTE FUNCTION jumia_pf.release_cancelled();
