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

REVOKE ALL ON public.jumia_product_export_batches FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.jumia_product_export_batches ENABLE ROW LEVEL SECURITY;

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

REVOKE ALL ON public.jumia_product_export_batch_feeds FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.jumia_product_export_batch_feeds ENABLE ROW LEVEL SECURITY;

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

REVOKE ALL ON public.jumia_product_export_batch_items FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public.jumia_product_export_batch_items ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_history_idx
  ON public.jumia_product_export_batch_items (merchant_id, batch_id, created_at, id);
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_product_idx
  ON public.jumia_product_export_batch_items (product_id, merchant_id);
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_variant_idx
  ON public.jumia_product_export_batch_items (variant_id, merchant_id)
  WHERE variant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS jumia_product_export_batch_items_feed_group_idx
  ON public.jumia_product_export_batch_items (merchant_id, batch_id, batch_feed_id);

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
