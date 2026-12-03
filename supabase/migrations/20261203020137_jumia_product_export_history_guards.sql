-- Live links are nullable on source deletion, while immutable source ids stay
-- as history. A direct privileged writer cannot attach another tenant's
-- product or a variant belonging to a different product.
CREATE OR REPLACE FUNCTION private.enforce_jumia_export_batch_item_source_scope()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source_link uuid;
BEGIN
  -- FK-driven unlinking adds no live reference. Keep immutable source identity
  -- and tenant bindings, but do not reacquire product locks while a variant
  -- delete holds the variant row (acceptance locks product before variant).
  IF TG_OP = 'UPDATE'
    AND NEW.merchant_id IS NOT DISTINCT FROM OLD.merchant_id
    AND NEW.source_product_id IS NOT DISTINCT FROM OLD.source_product_id
    AND NEW.source_variant_id IS NOT DISTINCT FROM OLD.source_variant_id
    AND (NEW.product_id IS NOT DISTINCT FROM OLD.product_id
      OR (NEW.product_id IS NULL AND NEW.variant_id IS NULL))
    AND (NEW.variant_id IS NOT DISTINCT FROM OLD.variant_id OR NEW.variant_id IS NULL)
    AND (NEW.product_id IS NOT NULL OR NEW.variant_id IS NULL) THEN
    RETURN NEW;
  END IF;

  IF NEW.product_id IS NOT NULL THEN
    SELECT product.id INTO v_source_link
    FROM public.products AS product
    WHERE product.id = NEW.product_id AND product.merchant_id = NEW.merchant_id
      AND product.id = NEW.source_product_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Jumia batch item product must match its merchant and source'
        USING ERRCODE = '23503';
    END IF;
  END IF;
  IF NEW.variant_id IS NOT NULL THEN
    SELECT variant.id INTO v_source_link
    FROM public.product_variants AS variant
    WHERE variant.id = NEW.variant_id AND variant.product_id = NEW.product_id
      AND variant.merchant_id = NEW.merchant_id
      AND variant.id = NEW.source_variant_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Jumia batch item variant must match its product and merchant'
        USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_jumia_export_batch_item_source_scope()
  FROM PUBLIC, anon, authenticated, service_role;

-- Parent-side guards complement the ID FKs: linked source rows cannot be
-- reassigned across merchants or variant families. Product deletion clears
-- both live links before product->variant cascades can split their identity.
CREATE OR REPLACE FUNCTION private.prevent_jumia_export_product_reparent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id AND EXISTS (
    SELECT 1 FROM public.jumia_product_export_batch_items AS item
    WHERE item.product_id = OLD.id AND item.merchant_id = OLD.merchant_id
  ) THEN
    RAISE EXCEPTION 'A product referenced by Jumia batch history cannot change merchant'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_jumia_export_product_reparent()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.unlink_jumia_export_product_before_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM public.jumia_product_export_batch_items AS item
    WHERE item.product_id = OLD.id AND item.merchant_id = OLD.merchant_id) THEN
    RETURN OLD;
  END IF;
  -- Catalog variant writes take the projection advisory lock and the parent.
  -- Pin that lock and every cascading child before locking any history row.
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(OLD.id::text, 0)) THEN
    RAISE EXCEPTION 'Jumia product history is busy; retry deletion' USING ERRCODE = '55P03';
  END IF;
  BEGIN
    PERFORM variant.id FROM public.product_variants AS variant
      WHERE variant.product_id = OLD.id ORDER BY variant.id FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'Jumia product history is busy; retry deletion' USING ERRCODE = '55P03';
  END;
  UPDATE public.jumia_product_export_batch_items AS item
  SET product_id = NULL, variant_id = NULL
  WHERE item.product_id = OLD.id AND item.merchant_id = OLD.merchant_id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION private.unlink_jumia_export_product_before_delete()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.prevent_jumia_export_variant_reparent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.product_id, NEW.merchant_id) IS DISTINCT FROM ROW(OLD.product_id, OLD.merchant_id)
    AND EXISTS (
      SELECT 1 FROM public.jumia_product_export_batch_items AS item
      WHERE item.variant_id = OLD.id AND item.product_id = OLD.product_id
        AND item.merchant_id = OLD.merchant_id
    ) THEN
    RAISE EXCEPTION 'A variant referenced by Jumia batch history cannot change product or merchant'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_jumia_export_variant_reparent()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER jumia_export_product_reparent_guard
  BEFORE UPDATE OF merchant_id ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.prevent_jumia_export_product_reparent();
CREATE TRIGGER jumia_export_product_history_unlink
  BEFORE DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.unlink_jumia_export_product_before_delete();
CREATE TRIGGER jumia_export_variant_reparent_guard
  BEFORE UPDATE OF product_id, merchant_id ON public.product_variants
  FOR EACH ROW EXECUTE FUNCTION private.prevent_jumia_export_variant_reparent();

CREATE OR REPLACE FUNCTION private.prevent_jumia_export_batch_identity_rewrite()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.merchant_id, NEW.integration_id, NEW.jumia_shop_id,
      NEW.business_client_code, NEW.country_code, NEW.selection_id, NEW.source_category_id,
      NEW.idempotency_key, NEW.request_contract, NEW.request_fingerprint, NEW.total_items,
      NEW.created_at)
    IS DISTINCT FROM ROW(OLD.merchant_id, OLD.integration_id, OLD.jumia_shop_id,
      OLD.business_client_code, OLD.country_code, OLD.selection_id, OLD.source_category_id,
      OLD.idempotency_key, OLD.request_contract, OLD.request_fingerprint, OLD.total_items,
      OLD.created_at) THEN
    RAISE EXCEPTION 'Jumia batch request identity is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_jumia_export_batch_identity_rewrite() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.prevent_jumia_export_batch_item_identity_rewrite()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.batch_id, NEW.merchant_id, NEW.source_product_id, NEW.source_variant_id,
      NEW.source_version, NEW.product_updated_at, NEW.variant_updated_at, NEW.parent_sku,
      NEW.seller_sku, NEW.jumia_category_code, NEW.mapping_intent, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.batch_id, OLD.merchant_id, OLD.source_product_id, OLD.source_variant_id,
      OLD.source_version, OLD.product_updated_at, OLD.variant_updated_at, OLD.parent_sku,
      OLD.seller_sku, OLD.jumia_category_code, OLD.mapping_intent, OLD.created_at) THEN
    RAISE EXCEPTION 'Jumia batch item source and request facts are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_jumia_export_batch_item_identity_rewrite() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.prevent_jumia_export_batch_feed_identity_rewrite()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.batch_id, NEW.merchant_id, NEW.business_client_code,
      NEW.jumia_category_code, NEW.chunk_index, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.batch_id, OLD.merchant_id, OLD.business_client_code,
      OLD.jumia_category_code, OLD.chunk_index, OLD.created_at)
    OR (OLD.feed_id IS NOT NULL AND NEW.feed_id IS DISTINCT FROM OLD.feed_id)
    OR (OLD.first_submission_attempt_at IS NOT NULL
      AND NEW.first_submission_attempt_at IS DISTINCT FROM OLD.first_submission_attempt_at)
    OR (OLD.last_attempt_at IS NOT NULL
      AND (NEW.last_attempt_at IS NULL OR NEW.last_attempt_at < OLD.last_attempt_at))
    OR (OLD.outbound_payload_digest IS NOT NULL
      AND NEW.outbound_payload_digest IS DISTINCT FROM OLD.outbound_payload_digest) THEN
    RAISE EXCEPTION 'Jumia feed identity and attempt evidence are immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_jumia_export_batch_feed_identity_rewrite() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER jumia_export_batch_identity_immutable
  BEFORE UPDATE ON public.jumia_product_export_batches
  FOR EACH ROW EXECUTE FUNCTION private.prevent_jumia_export_batch_identity_rewrite();
CREATE TRIGGER jumia_export_batch_item_identity_immutable
  BEFORE UPDATE ON public.jumia_product_export_batch_items
  FOR EACH ROW EXECUTE FUNCTION private.prevent_jumia_export_batch_item_identity_rewrite();

CREATE TRIGGER jumia_export_batch_item_source_scope
  BEFORE INSERT OR UPDATE OF merchant_id, source_product_id, source_variant_id, product_id, variant_id
  ON public.jumia_product_export_batch_items
  FOR EACH ROW EXECUTE FUNCTION private.enforce_jumia_export_batch_item_source_scope();
CREATE TRIGGER jumia_export_batch_feed_identity_immutable
  BEFORE UPDATE ON public.jumia_product_export_batch_feeds
  FOR EACH ROW EXECUTE FUNCTION private.prevent_jumia_export_batch_feed_identity_rewrite();

-- Any receipt, attempt marker, non-unsent feed state, or linked item state is
-- evidence. All cancellation paths share this deliberately conservative rule.
CREATE OR REPLACE FUNCTION private.jumia_export_group_has_attempt_evidence(
  p_batch_id uuid,
  p_merchant_id uuid,
  p_feed_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.jumia_product_export_batch_feeds AS feed
    WHERE feed.id = p_feed_id AND feed.batch_id = p_batch_id
      AND feed.merchant_id = p_merchant_id
      AND (feed.feed_id IS NOT NULL OR feed.first_submission_attempt_at IS NOT NULL
        OR feed.last_attempt_at IS NOT NULL OR feed.outbound_payload_digest IS NOT NULL
        OR feed.status NOT IN ('queued', 'cancelled'))
  ) OR EXISTS (
    SELECT 1 FROM public.jumia_product_export_batch_items AS item
    WHERE item.batch_feed_id = p_feed_id AND item.batch_id = p_batch_id
      AND item.merchant_id = p_merchant_id
      AND item.submission_status NOT IN ('queued', 'cancelled')
  );
$$;

REVOKE ALL ON FUNCTION private.jumia_export_group_has_attempt_evidence(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
