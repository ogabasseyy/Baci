-- Durable, inert Jumia batch intents. This migration intentionally creates no
-- feed/mapping rows on acceptance and defines no worker or provider capability.

-- Run once, chronologically. IF NOT EXISTS is a DDL guard, not permission to
-- adopt a partial table or a same-named index with a different definition.
DO $new_relations$
DECLARE
  existing_name text;
BEGIN
  SELECT name INTO existing_name FROM unnest(ARRAY[
    'public.jumia_product_export_batches',
    'public.jumia_product_export_batches_creator_idx',
    'public.jumia_product_export_batches_history_idx',
    'public.jumia_product_export_batches_integration_idx',
    'public.jumia_product_export_batch_feeds',
    'public.jumia_product_export_batch_feeds_claim_idx',
    'public.jumia_product_export_batch_feeds_batch_idx',
    'public.jumia_product_export_batch_feeds_history_idx',
    'public.jumia_product_export_batch_items',
    'public.jumia_product_export_batch_items_history_idx',
    'public.jumia_product_export_batch_items_product_idx',
    'public.jumia_product_export_batch_items_variant_idx',
    'public.jumia_product_export_batch_items_feed_group_idx'
  ]) AS target(name) WHERE pg_catalog.to_regclass(name) IS NOT NULL LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Unexpected existing Jumia export relation: %', existing_name USING ERRCODE = '42710';
  END IF;
END;
$new_relations$;

ALTER TABLE public.marketplace_integrations
  ADD CONSTRAINT marketplace_integrations_jumia_scope_unique UNIQUE (id, merchant_id, platform);

CREATE TABLE IF NOT EXISTS public.jumia_product_export_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE RESTRICT,
  integration_id uuid NOT NULL,
  integration_platform text GENERATED ALWAYS AS ('jumia'::text) STORED,
  jumia_shop_id text NOT NULL CHECK (btrim(jumia_shop_id) <> ''),
  business_client_code text NOT NULL CHECK (btrim(business_client_code) <> ''),
  country_code text NOT NULL CHECK (country_code = 'NG'),
  selection_id uuid NOT NULL,
  source_category_id uuid NOT NULL,
  idempotency_key text NOT NULL CHECK (btrim(idempotency_key) = idempotency_key AND char_length(idempotency_key) BETWEEN 8 AND 200),
  request_contract jsonb NOT NULL CHECK (jsonb_typeof(request_contract) = 'object'),
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'preflight' CHECK (status IN (
    'preflight', 'preflight_blocked', 'queued', 'submitting', 'in_progress',
    'completed', 'partial', 'failed', 'submission_unknown', 'cancelled'
  )),
  total_items integer NOT NULL CHECK (total_items > 0),
  cancelled_items integer NOT NULL DEFAULT 0 CHECK (cancelled_items >= 0 AND cancelled_items <= total_items),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT jumia_product_export_batches_integration_merchant_fk
    FOREIGN KEY (integration_id, merchant_id, integration_platform)
    REFERENCES public.marketplace_integrations(id, merchant_id, platform) ON DELETE RESTRICT,
  CONSTRAINT jumia_product_export_batches_merchant_key_unique UNIQUE (merchant_id, idempotency_key),
  CONSTRAINT jumia_product_export_batches_id_merchant_unique UNIQUE (id, merchant_id)
);

CREATE INDEX IF NOT EXISTS jumia_product_export_batches_creator_idx
  ON public.jumia_product_export_batches (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS jumia_product_export_batches_history_idx
  ON public.jumia_product_export_batches (merchant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS jumia_product_export_batches_integration_idx
  ON public.jumia_product_export_batches (merchant_id, integration_id, id);

-- The generated platform discriminator makes both directions a single native
-- FK check: a batch cannot reference a foreign merchant/platform, and a
-- referenced integration cannot be retargeted even by a concurrent writer.

CREATE TABLE IF NOT EXISTS public.jumia_product_export_batch_feeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE RESTRICT,
  business_client_code text NOT NULL CHECK (btrim(business_client_code) <> ''),
  jumia_category_code text NOT NULL CHECK (btrim(jumia_category_code) <> ''),
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  feed_id text CHECK (feed_id IS NULL OR btrim(feed_id) <> ''),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'submitting', 'processing', 'completed', 'failed',
    'submission_unknown', 'cancelled'
  )),
  attempt_token uuid,
  claim_owner text,
  claim_deadline timestamptz,
  outbound_payload_digest text CHECK (outbound_payload_digest IS NULL OR outbound_payload_digest ~ '^[0-9a-f]{64}$'),
  first_submission_attempt_at timestamptz,
  last_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT jumia_product_export_batch_feeds_batch_merchant_fk
    FOREIGN KEY (batch_id, merchant_id)
    REFERENCES public.jumia_product_export_batches(id, merchant_id) ON DELETE RESTRICT,
  CONSTRAINT jumia_product_export_batch_feeds_group_unique
    UNIQUE (batch_id, business_client_code, jumia_category_code, chunk_index),
  CONSTRAINT jumia_product_export_batch_feeds_id_batch_merchant_unique
    UNIQUE (id, batch_id, merchant_id),
  CONSTRAINT jumia_export_feed_scope_uq
    UNIQUE (id, batch_id, merchant_id, jumia_category_code)
);

CREATE INDEX IF NOT EXISTS jumia_product_export_batch_feeds_claim_idx
  ON public.jumia_product_export_batch_feeds (status, claim_deadline, created_at, id);
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_feeds_batch_idx
  ON public.jumia_product_export_batch_feeds (merchant_id, batch_id, chunk_index);
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_feeds_history_idx
  ON public.jumia_product_export_batch_feeds (merchant_id, batch_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION private.enforce_jumia_export_feed_destination_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.jumia_product_export_batches AS batch
    WHERE batch.id = NEW.batch_id AND batch.merchant_id = NEW.merchant_id
      AND batch.business_client_code = NEW.business_client_code
  ) THEN
    RAISE EXCEPTION 'Jumia feed destination must match its immutable batch intent'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_jumia_export_feed_destination_identity()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER jumia_export_feed_destination_identity
  BEFORE INSERT OR UPDATE OF batch_id, merchant_id, business_client_code
  ON public.jumia_product_export_batch_feeds
  FOR EACH ROW EXECUTE FUNCTION private.enforce_jumia_export_feed_destination_identity();

CREATE TABLE IF NOT EXISTS public.jumia_product_export_batch_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE RESTRICT,
  batch_feed_id uuid,
  source_product_id uuid NOT NULL,
  source_variant_id uuid,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id uuid REFERENCES public.product_variants(id) ON DELETE SET NULL,
  source_version text NOT NULL CHECK (source_version ~ '^[0-9a-f]{64}$'),
  product_updated_at timestamptz,
  variant_updated_at timestamptz,
  parent_sku text NOT NULL CHECK (btrim(parent_sku) <> ''),
  seller_sku text NOT NULL CHECK (btrim(seller_sku) <> ''),
  jumia_category_code text NOT NULL CHECK (btrim(jumia_category_code) <> ''),
  mapping_intent jsonb NOT NULL CHECK (jsonb_typeof(mapping_intent) = 'object'),
  duplicate_check_status text NOT NULL DEFAULT 'queued' CHECK (duplicate_check_status IN (
    'queued', 'checking', 'not_found', 'found', 'ambiguous', 'failed'
  )),
  preflight_claim_token uuid,
  preflight_claim_deadline timestamptz,
  preflight_claim_generation bigint NOT NULL DEFAULT 0 CHECK (preflight_claim_generation >= 0),
  submission_status text NOT NULL DEFAULT 'queued' CHECK (submission_status IN (
    'queued', 'processing', 'completed', 'failed', 'submission_unknown', 'cancelled'
  )),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT jumia_product_export_batch_items_batch_merchant_fk
    FOREIGN KEY (batch_id, merchant_id)
    REFERENCES public.jumia_product_export_batches(id, merchant_id) ON DELETE RESTRICT,
  CONSTRAINT jumia_product_export_batch_items_feed_fk
    FOREIGN KEY (batch_feed_id, batch_id, merchant_id, jumia_category_code)
    REFERENCES public.jumia_product_export_batch_feeds(id, batch_id, merchant_id, jumia_category_code) ON DELETE RESTRICT,
  CONSTRAINT jumia_product_export_batch_items_batch_sku_unique UNIQUE (batch_id, seller_sku)
);

CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_history_idx
  ON public.jumia_product_export_batch_items (merchant_id, batch_id, created_at, id);
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_product_idx
  ON public.jumia_product_export_batch_items (product_id, merchant_id);
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_variant_idx
  ON public.jumia_product_export_batch_items (variant_id, merchant_id)
  WHERE variant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_feed_group_idx
  ON public.jumia_product_export_batch_items (merchant_id, batch_id, batch_feed_id);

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

REVOKE ALL ON FUNCTION private.prevent_jumia_export_product_reparent()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.unlink_jumia_export_product_before_delete()
  FROM PUBLIC, anon, authenticated, service_role;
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

REVOKE ALL ON FUNCTION private.prevent_jumia_export_batch_identity_rewrite() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.prevent_jumia_export_batch_item_identity_rewrite() FROM PUBLIC, anon, authenticated, service_role;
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

ALTER TABLE public.jumia_product_export_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jumia_product_export_batch_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jumia_product_export_batch_feeds ENABLE ROW LEVEL SECURITY;

CREATE POLICY jumia_product_export_batches_read_policy
  ON public.jumia_product_export_batches FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.merchants AS merchant
      WHERE merchant.id = merchant_id AND merchant.user_id = (SELECT auth.uid())
    ) OR public.check_staff_permission(
      (SELECT auth.uid()), merchant_id, 'integrations', 'manage'
    )
  );
CREATE POLICY jumia_product_export_batch_items_read_policy
  ON public.jumia_product_export_batch_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.merchants AS merchant
      WHERE merchant.id = merchant_id AND merchant.user_id = (SELECT auth.uid())
    ) OR public.check_staff_permission(
      (SELECT auth.uid()), merchant_id, 'integrations', 'manage'
    )
  );
CREATE POLICY jumia_product_export_batch_feeds_read_policy
  ON public.jumia_product_export_batch_feeds FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.merchants AS merchant
      WHERE merchant.id = merchant_id AND merchant.user_id = (SELECT auth.uid())
    ) OR public.check_staff_permission(
      (SELECT auth.uid()), merchant_id, 'integrations', 'manage'
    )
  );

REVOKE ALL ON public.jumia_product_export_batches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.jumia_product_export_batch_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.jumia_product_export_batch_feeds FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.jumia_product_export_batches FROM service_role;
REVOKE ALL ON public.jumia_product_export_batch_items FROM service_role;
REVOKE ALL ON public.jumia_product_export_batch_feeds FROM service_role;
-- PostgREST table access is also a public API; RLS restricts rows, not columns.
GRANT SELECT (merchant_id, id, status, total_items, cancelled_items, business_client_code,
  country_code, integration_id, created_at, updated_at) ON public.jumia_product_export_batches TO authenticated;
GRANT SELECT (merchant_id, batch_id, id, source_product_id, source_variant_id, batch_feed_id,
  submission_status, duplicate_check_status, created_at) ON public.jumia_product_export_batch_items TO authenticated;
GRANT SELECT (merchant_id, batch_id, id, feed_id, status, chunk_index, created_at)
  ON public.jumia_product_export_batch_feeds TO authenticated;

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

CREATE OR REPLACE FUNCTION public.create_jumia_product_export_batch_intent(p_intent jsonb)
RETURNS TABLE(batch_id uuid, status text, total_items integer, replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_merchant_id uuid;
  v_integration_id uuid;
  v_selection_id uuid;
  v_category_id uuid;
  v_key text;
  v_business_client text;
  v_contract jsonb;
  v_fingerprint text;
  v_batch public.jumia_product_export_batches%ROWTYPE;
  v_integration public.marketplace_integrations%ROWTYPE;
  v_selection public.jumia_product_export_selections%ROWTYPE;
  v_product_ids uuid[];
  v_source_versions jsonb;
  v_items jsonb;
  v_item jsonb;
  v_product_id uuid;
  v_variant_id uuid;
  v_version text;
  v_accept_at timestamptz;
  v_source_snapshot jsonb;
  v_source_record jsonb;
  v_inserted_count integer := 0;
  v_inserted_rows integer;
  v_expected_variants uuid[];
  v_actual_variants uuid[];
  v_has_variants boolean;
  v_product_item_count integer;
  v_total_product_items integer;
  v_item_count integer;
BEGIN
  -- Bound direct RPC work before array normalization and product/source loops.
  IF v_user_id IS NULL OR jsonb_typeof(p_intent) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Not authorized to create Jumia export intent' USING ERRCODE = '42501';
  END IF;
  IF octet_length(p_intent::text) > 2097152
    OR jsonb_typeof(p_intent->'productIds') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_intent->'sourceVersions') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_intent->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Jumia export intent exceeds bounded request limits' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_intent->'productIds') NOT BETWEEN 1 AND 500
    OR jsonb_array_length(p_intent->'sourceVersions') NOT BETWEEN 1 AND 500
    OR jsonb_array_length(p_intent->'items') NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Jumia export intent exceeds bounded request limits' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_merchant_id := (p_intent->>'merchantId')::uuid;
    v_integration_id := (p_intent->>'integrationId')::uuid;
    v_selection_id := (p_intent->>'selectionId')::uuid;
    v_category_id := (p_intent->>'sourceCategoryId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Invalid Jumia export intent identifiers' USING ERRCODE = '22023';
  END;
  IF jsonb_typeof(p_intent->'idempotencyKey') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid Jumia export intent contract' USING ERRCODE = '22023';
  END IF;
  v_key := p_intent->>'idempotencyKey';
  v_business_client := p_intent->>'businessClientCode';
  IF p_intent ? 'jumiaEnvironment' THEN
    RAISE EXCEPTION 'Jumia runtime environment is not part of the intent contract'
      USING ERRCODE = '22023';
  END IF;
  IF v_business_client IS NULL OR btrim(v_business_client) = '' THEN
    RAISE EXCEPTION 'Invalid Jumia export intent contract' USING ERRCODE = '22023';
  END IF;
  IF v_merchant_id IS NULL OR v_integration_id IS NULL OR v_selection_id IS NULL
    OR v_category_id IS NULL OR v_key IS NULL OR btrim(v_key) <> v_key
    OR char_length(v_key) NOT BETWEEN 8 AND 200 THEN
    RAISE EXCEPTION 'Invalid Jumia export intent contract' USING ERRCODE = '22023';
  END IF;
  IF NOT (
    EXISTS (SELECT 1 FROM public.merchants AS merchant
      WHERE merchant.id = v_merchant_id AND merchant.user_id = v_user_id)
    OR public.check_staff_permission(v_user_id, v_merchant_id, 'integrations', 'manage')
  ) THEN
    RAISE EXCEPTION 'Not authorized to manage Jumia export intent' USING ERRCODE = '42501';
  END IF;

  BEGIN
    SELECT pg_catalog.array_agg(parsed.id ORDER BY parsed.id)
    INTO v_product_ids
    FROM (
      SELECT value::uuid AS id FROM jsonb_array_elements_text(p_intent->'productIds')
    ) AS parsed;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Jumia product selection contains invalid IDs' USING ERRCODE = '22023';
  END;
  IF cardinality(v_product_ids) <> jsonb_array_length(p_intent->'productIds')
    OR (SELECT count(DISTINCT id) FROM unnest(v_product_ids) AS id) <> cardinality(v_product_ids) THEN
    RAISE EXCEPTION 'Jumia product selection contains invalid or duplicate IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_intent->'sourceVersions') AS input(item)
    WHERE jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR (item->>'productId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'sourceVersion') IS DISTINCT FROM 'string') THEN
    RAISE EXCEPTION 'Invalid Jumia source version contract' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('productId', (item->>'productId')::uuid, 'sourceVersion', item->'sourceVersion')
                   ORDER BY (item->>'productId')::uuid)
  INTO v_source_versions
  FROM jsonb_array_elements(p_intent->'sourceVersions') AS rows(item);
  -- Replay identity is the persisted, typed wire contract, never extra UI keys.
  -- JSONB preserves all mapping choices independent of object-key order.
  IF EXISTS (SELECT FROM jsonb_array_elements(p_intent->'items') AS input(item)
    WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR (item->>'productId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR (item->>'variantId' IS NOT NULL AND (jsonb_typeof(item->'variantId') <> 'string'
        OR (item->>'variantId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
      OR jsonb_typeof(item->'parentSku') IS DISTINCT FROM 'string' OR btrim(item->>'parentSku') = ''
      OR jsonb_typeof(item->'sellerSku') IS DISTINCT FROM 'string' OR btrim(item->>'sellerSku') = ''
      OR jsonb_typeof(item->'jumiaCategoryCode') IS DISTINCT FROM 'string' OR btrim(item->>'jumiaCategoryCode') = ''
      OR jsonb_typeof(item->'mappingIntent') IS DISTINCT FROM 'object') THEN
    RAISE EXCEPTION 'Invalid Jumia item contract' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(jsonb_build_object(
    'productId', (item->>'productId')::uuid, 'variantId', (item->>'variantId')::uuid,
    'parentSku', item->'parentSku', 'sellerSku', item->'sellerSku',
    'jumiaCategoryCode', item->'jumiaCategoryCode', 'mappingIntent', item->'mappingIntent'
  ) ORDER BY (item->>'productId')::uuid, (item->>'variantId')::uuid)
  INTO v_items FROM jsonb_array_elements(p_intent->'items') AS input(item);
  v_contract := jsonb_build_object(
    'integrationId', v_integration_id,
    'businessClientCode', v_business_client,
    'selectionId', v_selection_id,
    'sourceCategoryId', v_category_id,
    'productIds', to_jsonb(v_product_ids),
    'sourceVersions', COALESCE(v_source_versions, '[]'::jsonb),
    'items', COALESCE(v_items, '[]'::jsonb)
  );
  v_fingerprint := encode(extensions.digest(convert_to(v_contract::text, 'UTF8'), 'sha256'), 'hex');

  -- Serialize same-key calls before mutable eligibility checks. Authentication
  -- and current merchant permission above still apply to replay.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_merchant_id::text || ':' || v_key, 0)
  );
  SELECT batch.* INTO v_batch
  FROM public.jumia_product_export_batches AS batch
  WHERE batch.merchant_id = v_merchant_id AND batch.idempotency_key = v_key;
  IF FOUND THEN
    IF v_batch.request_contract IS DISTINCT FROM v_contract THEN
      RAISE EXCEPTION 'Jumia idempotency key conflicts with an existing request' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_batch.id, v_batch.status, v_batch.total_items, true;
    RETURN;
  END IF;

  -- The integration is the first business row lock for new work; its metadata
  -- is identity only, not provider evidence. A future worker must resolve and
  -- revalidate the exact runtime environment immediately before remote work.
  -- Later claim
  -- and cancellation paths use integration -> batch -> feed consistently.
  SELECT integration.* INTO v_integration
  FROM public.marketplace_integrations AS integration
  WHERE integration.id = v_integration_id AND integration.merchant_id = v_merchant_id
  FOR UPDATE;
  IF NOT FOUND OR v_integration.platform IS DISTINCT FROM 'jumia' OR v_integration.is_active IS NOT TRUE
    OR upper(btrim(v_integration.country_code)) IS DISTINCT FROM 'NG' OR v_integration.shop_id IS NULL
    OR btrim(v_integration.shop_id) = '' OR v_integration.marketplace_key IS NULL
    OR btrim(v_integration.marketplace_key) = ''
    OR lower(btrim(v_integration.shop_id)) IN ('oauth', 'default', 'unknown', 'null', 'undefined')
    OR lower(btrim(v_integration.marketplace_key)) IN ('default', 'oauth', 'unknown', 'null', 'undefined')
    OR v_integration.marketplace_key IS DISTINCT FROM v_business_client THEN
    RAISE EXCEPTION 'Jumia integration destination unavailable' USING ERRCODE = '55000';
  END IF;
  v_business_client := v_integration.marketplace_key;
  -- Fresh temporal eligibility is sampled only after all source locks below.
  -- Catalog writers can lock a child row before their media/projection trigger
  -- locks its parent. Never wait on a source row with earlier source locks held.
  -- An equivalent accepted key has already returned; contention is not stale input.
  BEGIN
    SELECT selection.* INTO v_selection
    FROM public.jumia_product_export_selections AS selection
    WHERE selection.id = v_selection_id AND selection.merchant_id = v_merchant_id
      AND selection.source_category_id = v_category_id
    FOR UPDATE NOWAIT;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Jumia selection is unavailable or expired' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.categories AS category
      WHERE category.id = v_category_id AND category.merchant_id = v_merchant_id
        AND category.is_active IS TRUE AND lower(btrim(category.name)) = 'gaming'
    ) THEN
      RAISE EXCEPTION 'Canonical Gaming category is unavailable' USING ERRCODE = '22023';
    END IF;
    PERFORM snapshot.product_id FROM public.jumia_product_export_selection_items AS snapshot
      WHERE snapshot.selection_id = v_selection_id AND snapshot.merchant_id = v_merchant_id
        AND snapshot.product_id = ANY(v_product_ids)
      ORDER BY snapshot.product_id FOR UPDATE NOWAIT;

    -- Linearize acceptance against catalog writes with narrow, deterministic
    -- locks. The snapshot below is then the only source read used for inserts.
    PERFORM product.id FROM public.products AS product
      WHERE product.id = ANY(v_product_ids) AND product.merchant_id = v_merchant_id
      ORDER BY product.id FOR UPDATE NOWAIT;
    PERFORM category.id FROM public.categories AS category
      WHERE category.merchant_id = v_merchant_id AND category.id IN (
        SELECT product.category_id FROM public.products AS product
        WHERE product.id = ANY(v_product_ids) AND product.merchant_id = v_merchant_id
        UNION
        SELECT membership.category_id FROM public.product_categories AS membership
        WHERE membership.product_id = ANY(v_product_ids)
      )
      ORDER BY category.id FOR UPDATE NOWAIT;
    PERFORM membership.product_id FROM public.product_categories AS membership
      WHERE membership.product_id = ANY(v_product_ids)
      ORDER BY membership.product_id, membership.category_id FOR UPDATE NOWAIT;
    PERFORM variant.id FROM public.product_variants AS variant
      WHERE variant.product_id = ANY(v_product_ids) AND variant.merchant_id = v_merchant_id
      ORDER BY variant.product_id, variant.id FOR UPDATE NOWAIT;
    PERFORM image.id FROM public.product_feed_images AS image
      WHERE image.product_id = ANY(v_product_ids) AND image.merchant_id = v_merchant_id
      ORDER BY image.product_id, image.id FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'Jumia selection source is busy; reload and retry' USING ERRCODE = '55P03';
  END;

  v_accept_at := pg_catalog.clock_timestamp();
  IF private.merchant_has_marketplace_sync_v1(v_merchant_id, v_accept_at) IS NOT TRUE THEN
    RAISE EXCEPTION 'Marketplace sync entitlement required' USING ERRCODE = '42501';
  END IF;
  IF v_selection.expires_at <= v_accept_at THEN
    RAISE EXCEPTION 'Jumia selection is unavailable or expired' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'productId', source.product_id,
    'sourceVersion', source.source_version,
    'productUpdatedAt', source.projection #>> '{product,updatedAt}',
    'hasVariants', source.projection #>> '{product,hasVariants}',
    'variants', COALESCE(source.projection->'variants', '[]'::jsonb)
  ) ORDER BY source.product_id)
  INTO v_source_snapshot
  FROM (
    SELECT selected.product_id,
      private.jumia_product_export_source_projection_v1(v_merchant_id, selected.product_id) AS projection,
      private.jumia_product_export_source_version_v1(v_merchant_id, selected.product_id) AS source_version
    FROM unnest(v_product_ids) AS selected(product_id)
  ) AS source;

  IF jsonb_array_length(COALESCE(v_source_versions, '[]'::jsonb)) <> cardinality(v_product_ids)
    OR (SELECT count(DISTINCT item->>'productId') FROM jsonb_array_elements(v_source_versions) AS rows(item)) <> cardinality(v_product_ids) THEN
    RAISE EXCEPTION 'Jumia source versions must cover each selected product exactly once' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM unnest(v_product_ids) AS selected(product_id)
    LEFT JOIN public.jumia_product_export_selection_items AS snapshot
      ON snapshot.selection_id = v_selection_id AND snapshot.merchant_id = v_merchant_id
      AND snapshot.product_id = selected.product_id
    LEFT JOIN jsonb_array_elements(v_source_versions) AS supplied(value)
      ON supplied.value->>'productId' = selected.product_id::text
    WHERE snapshot.product_id IS NULL
      OR supplied.value->>'sourceVersion' IS DISTINCT FROM snapshot.source_version
      OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_source_snapshot) AS current(value)
        WHERE current.value->>'productId' = selected.product_id::text
          AND current.value->>'sourceVersion' = snapshot.source_version
      )
      OR NOT EXISTS (
        SELECT 1 FROM public.products AS product
        WHERE product.id = selected.product_id AND product.merchant_id = v_merchant_id
          AND product.status = 'active'
          AND (product.category_id = v_category_id OR EXISTS (
            SELECT 1 FROM public.product_categories AS membership
            WHERE membership.product_id = product.id AND membership.category_id = v_category_id
          ))
      )
  ) THEN
    RAISE EXCEPTION 'Jumia selection source is stale or out of scope' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer INTO v_item_count FROM jsonb_array_elements(v_items);
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_items) AS rows(item)
    WHERE NOT (item->>'productId') = ANY(SELECT selected::text FROM unnest(v_product_ids) AS selected)
  ) THEN
    RAISE EXCEPTION 'Jumia item intent is invalid or outside the selection' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_product_ids) AS selected(product_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_items) AS rows(item)
      WHERE item->>'productId' = selected.product_id::text
    )
  ) THEN
    RAISE EXCEPTION 'Jumia item intent must cover every selected product' USING ERRCODE = '22023';
  END IF;
  FOREACH v_product_id IN ARRAY v_product_ids LOOP
    SELECT current.value INTO v_source_record
    FROM jsonb_array_elements(v_source_snapshot) AS current(value)
    WHERE current.value->>'productId' = v_product_id::text;
    v_has_variants := (v_source_record->>'hasVariants')::boolean;
    SELECT COALESCE(array_agg((variant.value->>'id')::uuid ORDER BY variant.value->>'id'), ARRAY[]::uuid[])
      INTO v_expected_variants
    FROM jsonb_array_elements(v_source_record->'variants') AS variant(value)
    WHERE COALESCE((variant.value->>'isInventoryAnchor')::boolean, false) IS FALSE;
    SELECT COALESCE(array_agg((item->>'variantId')::uuid ORDER BY item->>'variantId'), ARRAY[]::uuid[]),
      count(*)::integer
      INTO v_actual_variants, v_product_item_count
    FROM jsonb_array_elements(v_items) AS rows(item)
    WHERE item->>'productId' = v_product_id::text
      AND item->>'variantId' IS NOT NULL;
    SELECT count(*)::integer INTO v_total_product_items
    FROM jsonb_array_elements(v_items) AS rows(item)
    WHERE item->>'productId' = v_product_id::text;
    IF v_has_variants IS TRUE THEN
      IF cardinality(v_expected_variants) = 0 OR v_expected_variants IS DISTINCT FROM v_actual_variants
        OR v_product_item_count <> cardinality(v_expected_variants)
        OR v_total_product_items <> cardinality(v_expected_variants) THEN
        RAISE EXCEPTION 'Jumia item intent must cover every current sellable variant' USING ERRCODE = '22023';
      END IF;
    ELSE
      SELECT count(*)::integer INTO v_product_item_count
      FROM jsonb_array_elements(v_items) AS rows(item)
      WHERE item->>'productId' = v_product_id::text
        AND item->>'variantId' IS NULL;
      IF v_product_item_count <> 1 OR v_total_product_items <> 1 THEN
        RAISE EXCEPTION 'Non-variant Jumia products require one product item' USING ERRCODE = '22023';
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.jumia_product_export_batches (
    merchant_id, integration_id, jumia_shop_id,
    business_client_code, country_code, selection_id, source_category_id,
    idempotency_key, request_contract, request_fingerprint, total_items, created_by
  ) VALUES (
    v_merchant_id, v_integration_id, v_integration.shop_id,
    v_integration.marketplace_key, upper(v_integration.country_code), v_selection_id,
    v_category_id, v_key, v_contract, v_fingerprint, v_item_count, v_user_id
  ) RETURNING * INTO v_batch;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items)
  LOOP
    v_product_id := (v_item->>'productId')::uuid;
    v_variant_id := (v_item->>'variantId')::uuid;
    SELECT current.value INTO v_source_record
    FROM jsonb_array_elements(v_source_snapshot) AS current(value)
    WHERE current.value->>'productId' = v_product_id::text;
    v_version := v_source_record->>'sourceVersion';
    IF v_version IS NULL THEN
      RAISE EXCEPTION 'Jumia source disappeared during intent acceptance' USING ERRCODE = '22023';
    END IF;
    IF v_variant_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_source_record->'variants') AS variant(value)
      WHERE variant.value->>'id' = v_variant_id::text
        AND COALESCE((variant.value->>'isInventoryAnchor')::boolean, false) IS FALSE
    ) THEN
      RAISE EXCEPTION 'Jumia variant is unavailable or not sellable' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.jumia_product_export_batch_items (
      batch_id, merchant_id, source_product_id, source_variant_id,
      product_id, variant_id, source_version, product_updated_at,
      variant_updated_at, parent_sku, seller_sku, jumia_category_code, mapping_intent
    )
    SELECT v_batch.id, v_merchant_id, v_product_id, v_variant_id,
      v_product_id, v_variant_id, v_version,
      (v_source_record->>'productUpdatedAt')::timestamptz,
      (SELECT (variant.value->>'updatedAt')::timestamptz
       FROM jsonb_array_elements(v_source_record->'variants') AS variant(value)
       WHERE variant.value->>'id' = v_variant_id::text),
      v_item->>'parentSku', v_item->>'sellerSku', v_item->>'jumiaCategoryCode',
      v_item->'mappingIntent'
    ;
    GET DIAGNOSTICS v_inserted_rows = ROW_COUNT;
    v_inserted_count := v_inserted_count + v_inserted_rows;
  END LOOP;

  IF v_inserted_count <> v_item_count THEN
    RAISE EXCEPTION 'Jumia source changed during intent acceptance' USING ERRCODE = '22023';
  END IF;

  -- The accepted intent is inert: no feed group or mapping is created here.
  RETURN QUERY SELECT v_batch.id, v_batch.status, v_batch.total_items, false;
END;
$$;

REVOKE ALL ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb)
  TO authenticated;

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

REVOKE ALL ON FUNCTION public.cancel_jumia_product_export_batch(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_jumia_product_export_batch(uuid, uuid)
  TO authenticated;
REVOKE ALL ON FUNCTION public.cancel_unsent_jumia_product_export_batch_items(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_unsent_jumia_product_export_batch_items(uuid, uuid)
  TO authenticated;

COMMENT ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb) IS
  'Stores an authorized, source-checked, idempotent Jumia export intent. Connection metadata is not provider evidence; runtime environment must be stamped and revalidated by a future worker before any remote operation. It never creates mappings or feeds and does not authorize provider submission.';
COMMENT ON FUNCTION public.cancel_jumia_product_export_batch(uuid, uuid) IS
  'Cancels a batch only when no receipt, attempt marker, non-unsent feed state, or attempted linked item exists; preserves evidence and fences every queued row.';
COMMENT ON FUNCTION public.cancel_unsent_jumia_product_export_batch_items(uuid, uuid) IS
  'Cancels only queued feed groups with no attempt evidence and preserves every attempted or unknown group.';

NOTIFY pgrst, 'reload schema';
