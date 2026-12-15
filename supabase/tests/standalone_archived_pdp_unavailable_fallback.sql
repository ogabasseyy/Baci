-- Regression suite for standalone archived PDP unavailable fallback
-- (`20261214183000_standalone_archived_pdp_unavailable_fallback.sql`).

BEGIN;

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

DO $fixtures$
DECLARE
  v_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000901';
  v_category_id constant uuid := '4d19ab10-0000-4000-8000-000000000902';
  v_active_parent_id constant uuid := '4d19ab10-0000-4000-8000-000000000903';
  v_blank_parent_id constant uuid := '4d19ab10-0000-4000-8000-000000000904';
  v_standalone_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000905';
  v_child_redirect_id constant uuid := '4d19ab10-0000-4000-8000-000000000906';
  v_child_blank_parent_id constant uuid := '4d19ab10-0000-4000-8000-000000000907';
  v_draft_product_id constant uuid := '4d19ab10-0000-4000-8000-000000000908';
  v_unpublished_admin_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000911';
  v_unpublished_admin_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000912';
  v_uuidv7_archived_id constant uuid := '0193c4d0-0000-7000-8000-000000000913';
  v_never_published_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000914';
  v_draft_then_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000915';
  v_reassigned_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000916';
  v_backfill_evidenced_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000917';
  v_reassigned_active_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000918';
  v_reassigned_forfeit_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000919';
  v_late_publish_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000920';
  v_archived_before_publish_id constant uuid := '4d19ab10-0000-4000-8000-000000000921';
  v_active_when_published_id constant uuid := '4d19ab10-0000-4000-8000-000000000922';
  v_active_then_draft_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000923';
  v_unpublished_admin_active_id constant uuid := '4d19ab10-0000-4000-8000-000000000924';
BEGIN
  INSERT INTO public.merchants (
    id,
    email,
    business_name,
    slug,
    is_published,
    is_platform_admin
  ) VALUES
    (
      v_merchant_id,
      'standalone-archived-pdp@example.test',
      'Standalone Archived PDP Fixture',
      'standalone-archived-pdp-fixture',
      true,
      false
    ),
    (
      v_unpublished_admin_merchant_id,
      'unpublished-admin-archived-pdp@example.test',
      'Unpublished Admin Archived Fixture',
      'unpublished-admin-archived-fixture',
      false,
      true
    ),
    (
      v_reassigned_merchant_id,
      'reassigned-archived-pdp@example.test',
      'Reassigned Archived PDP Fixture',
      'reassigned-archived-pdp-fixture',
      true,
      false
    ),
    (
      v_late_publish_merchant_id,
      'late-publish-archived-pdp@example.test',
      'Late Publish Archived PDP Fixture',
      'late-publish-archived-pdp-fixture',
      false,
      false
    );

  INSERT INTO public.categories (id, merchant_id, name, slug, is_active)
  VALUES (
    v_category_id,
    v_merchant_id,
    'Smartphones',
    'smartphones',
    true
  );

  INSERT INTO public.products (
    id,
    merchant_id,
    category_id,
    parent_product_id,
    name,
    slug,
    price,
    status,
    has_variants,
    has_condition_offers,
    manage_stock,
    stock,
    stock_quantity,
    inventory_tracking_policy,
    schema_markup
  ) VALUES
    (
      v_active_parent_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Active Parent Phone',
      'active-parent-phone',
      350000,
      'active',
      false,
      false,
      false,
      0,
      0,
      'off',
      NULL
    ),
    (
      v_blank_parent_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Blank Slug Parent Phone',
      '   ',
      350000,
      'active',
      false,
      false,
      false,
      0,
      0,
      'off',
      NULL
    ),
    (
      v_standalone_archived_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Tecno Spark Slim',
      'tecno-spark-slim',
      215000,
      'active',
      true,
      true,
      false,
      8,
      8,
      'serialized_then_unlimited',
      '{"brand":{"name":"Tecno"},"offers":{"@type":"Offer","availability":"https://schema.org/InStock","price":215000}}'::jsonb
    ),
    (
      v_child_redirect_id,
      v_merchant_id,
      v_category_id,
      v_active_parent_id,
      'Archived Consolidated Child',
      'archived-consolidated-child',
      320000,
      'archived',
      false,
      false,
      false,
      0,
      0,
      'off',
      NULL
    ),
    (
      v_child_blank_parent_id,
      v_merchant_id,
      v_category_id,
      v_blank_parent_id,
      'Archived Child With Blank Parent',
      'archived-child-blank-parent',
      320000,
      'archived',
      false,
      false,
      false,
      0,
      0,
      'off',
      NULL
    ),
    (
      v_draft_product_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Draft Phone',
      'draft-phone',
      210000,
      'draft',
      false,
      false,
      false,
      0,
      0,
      'off',
      NULL
    ),
    (
      v_unpublished_admin_archived_id,
      v_unpublished_admin_merchant_id,
      NULL,
      NULL,
      'Unpublished Admin Archived Phone',
      'unpublished-admin-archived-phone',
      250000,
      'active',
      false,
      false,
      false,
      5,
      5,
      'off',
      NULL
    ),
    (
      v_uuidv7_archived_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'UUIDv7 Archived Phone',
      'uuidv7-archived-phone',
      195000,
      'active',
      false,
      false,
      false,
      3,
      3,
      'off',
      NULL
    ),
    (
      v_never_published_archived_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Never Published Direct Archived Phone',
      'never-published-archived-phone',
      260000,
      'archived',
      false,
      false,
      false,
      4,
      4,
      'off',
      NULL
    ),
    (
      v_draft_then_archived_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Draft Archived Before First Publication',
      'draft-then-archived-phone',
      275000,
      'draft',
      false,
      false,
      false,
      4,
      4,
      'off',
      NULL
    ),
    (
      v_backfill_evidenced_archived_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Pre-Migration Evidenced Archived Phone',
      'backfill-evidenced-archived-phone',
      280000,
      'archived',
      false,
      false,
      false,
      2,
      2,
      'off',
      NULL
    ),
    (
      v_reassigned_active_archived_id,
      v_merchant_id,
      NULL,
      NULL,
      'Reassigned While Active Then Archived Phone',
      'reassigned-active-archived-phone',
      290000,
      'active',
      false,
      false,
      false,
      3,
      3,
      'off',
      NULL
    ),
    (
      v_reassigned_forfeit_archived_id,
      v_merchant_id,
      NULL,
      NULL,
      'Archived Then Reassigned Forfeit Phone',
      'reassigned-forfeit-archived-phone',
      295000,
      'active',
      false,
      false,
      false,
      3,
      3,
      'off',
      NULL
    ),
    (
      v_archived_before_publish_id,
      v_late_publish_merchant_id,
      NULL,
      NULL,
      'Active Only While Unpublished Phone',
      'archived-before-store-publish-phone',
      305000,
      'active',
      false,
      false,
      false,
      2,
      2,
      'off',
      NULL
    ),
    (
      v_active_when_published_id,
      v_late_publish_merchant_id,
      NULL,
      NULL,
      'Active When Store Published Then Archived Phone',
      'active-when-store-published-phone',
      310000,
      'active',
      false,
      false,
      false,
      2,
      2,
      'off',
      NULL
    ),
    (
      v_active_then_draft_archived_id,
      v_merchant_id,
      v_category_id,
      NULL,
      'Published Then Draft Opt-Out Then Archived Phone',
      'active-then-draft-archived-phone',
      315000,
      'active',
      false,
      false,
      false,
      2,
      2,
      'off',
      NULL
    ),
    (
      v_unpublished_admin_active_id,
      v_unpublished_admin_merchant_id,
      NULL,
      NULL,
      'Unpublished Admin Active Preview Phone',
      'unpublished-admin-active-phone',
      265000,
      'active',
      false,
      false,
      false,
      4,
      4,
      'off',
      NULL
    );

  -- Pre-existing archived rows (even with preview view_count or feed preparation rows)
  -- must NOT be backfilled without live `active` status on a published merchant.
  UPDATE public.products
  SET view_count = 25
  WHERE id = v_never_published_archived_id;

  INSERT INTO public.product_feed_images (
    merchant_id,
    product_id,
    source_url,
    verified_url,
    verified_format,
    status,
    is_primary,
    position
  ) VALUES (
    v_merchant_id,
    v_backfill_evidenced_archived_id,
    'https://cdn.example.test/evidenced-archived.jpg',
    'https://cdn.example.test/evidenced-archived.jpg',
    'jpeg',
    'verified',
    true,
    0
  );

  PERFORM private.backfill_product_publication_history();

  -- Opt out a previously published SKU via `active -> draft` before archiving it.
  UPDATE public.products
  SET status = 'draft'
  WHERE id = v_active_then_draft_archived_id;

  -- Archive one SKU while `v_late_publish_merchant_id` is still unpublished, then
  -- publish the merchant while the second SKU (`v_active_when_published_id`) is active,
  -- and finally archive that second SKU.
  UPDATE public.products
  SET status = 'archived'
  WHERE id = v_archived_before_publish_id;

  UPDATE public.merchants
  SET is_published = true
  WHERE id = v_late_publish_merchant_id;

  -- Reassign an active SKU across merchants without changing `status`, then archive it.
  UPDATE public.products
  SET merchant_id = v_reassigned_merchant_id
  WHERE id = v_reassigned_active_archived_id;

  -- Transition previously active SKUs and the draft opt-out SKUs to `archived`.
  UPDATE public.products
  SET status = 'archived'
  WHERE id IN (
    v_standalone_archived_id,
    v_unpublished_admin_archived_id,
    v_uuidv7_archived_id,
    v_draft_then_archived_id,
    v_reassigned_active_archived_id,
    v_reassigned_forfeit_archived_id,
    v_active_when_published_id,
    v_active_then_draft_archived_id
  );

  -- Reassigning an already-archived SKU to another merchant clears the old owner's history.
  UPDATE public.products
  SET merchant_id = v_reassigned_merchant_id
  WHERE id = v_reassigned_forfeit_archived_id;

  INSERT INTO public.product_variants (
    id,
    merchant_id,
    product_id,
    sku,
    attributes,
    stock_quantity,
    is_inventory_anchor,
    inventory_tracking_policy
  ) VALUES (
    '4d19ab10-0000-4000-8000-000000000909'::uuid,
    v_merchant_id,
    v_standalone_archived_id,
    'SPARK-SLIM-256',
    '{"storage":"256GB"}'::jsonb,
    5,
    false,
    'serialized_then_unlimited'
  );

  INSERT INTO public.product_offers (
    id,
    merchant_id,
    product_id,
    condition,
    price,
    stock_quantity,
    status
  ) VALUES (
    '4d19ab10-0000-4000-8000-000000000910'::uuid,
    v_merchant_id,
    v_standalone_archived_id,
    'used',
    185000,
    4,
    'active'
  );
END;
$fixtures$;

SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);

DO $assertions$
DECLARE
  v_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000901';
  v_slugs text[];
  v_preflight record;
  v_resolution record;
  v_core record;
BEGIN
  -- 1. Slug set admits active, standalone archived, and valid archived alias,
  --    while excluding broken blank-parent child and draft.
  v_slugs := public.get_merchant_product_slug_set(v_merchant_id);
  IF NOT ('tecno-spark-slim' = ANY(v_slugs))
    OR NOT ('active-parent-phone' = ANY(v_slugs))
    OR NOT ('archived-consolidated-child' = ANY(v_slugs))
    OR ('backfill-evidenced-archived-phone' = ANY(v_slugs))
    OR ('active-then-draft-archived-phone' = ANY(v_slugs))
    OR ('archived-child-blank-parent' = ANY(v_slugs))
    OR ('draft-phone' = ANY(v_slugs))
    OR ('never-published-archived-phone' = ANY(v_slugs))
    OR ('draft-then-archived-phone' = ANY(v_slugs))
  THEN
    RAISE EXCEPTION 'unexpected slug set contents: %', v_slugs;
  END IF;

  -- 2. Preflight resolves standalone archived product as present + active route match
  --    for both canonical slug and direct UUID lookups.
  SELECT * INTO v_preflight
  FROM public.get_storefront_pdp_preflight(
    'standalone-archived-pdp-fixture',
    'tecno-spark-slim'
  );
  IF v_preflight.storefront_status IS DISTINCT FROM 'published'
    OR v_preflight.present IS DISTINCT FROM true
    OR v_preflight.match_kind IS DISTINCT FROM 'active'
    OR v_preflight.product_slug IS DISTINCT FROM 'tecno-spark-slim'
    OR v_preflight.category_slug IS DISTINCT FROM 'smartphones'
  THEN
    RAISE EXCEPTION 'standalone archived preflight mismatch: %', v_preflight;
  END IF;

  SELECT * INTO v_preflight
  FROM public.get_storefront_pdp_preflight(
    'standalone-archived-pdp-fixture',
    '4d19ab10-0000-4000-8000-000000000905'
  );
  IF v_preflight.storefront_status IS DISTINCT FROM 'published'
    OR v_preflight.present IS DISTINCT FROM true
    OR v_preflight.match_kind IS DISTINCT FROM 'active'
    OR v_preflight.product_slug IS DISTINCT FROM 'tecno-spark-slim'
  THEN
    RAISE EXCEPTION 'standalone archived UUID preflight mismatch: %', v_preflight;
  END IF;

  -- 3. Slug resolution marks standalone archived present with no redirect target.
  SELECT * INTO v_resolution
  FROM public.get_merchant_product_slug_resolution(
    v_merchant_id,
    'tecno-spark-slim'
  );
  IF v_resolution.present IS DISTINCT FROM true
    OR v_resolution.redirect_product_id IS NOT NULL
  THEN
    RAISE EXCEPTION 'standalone archived slug resolution mismatch: %', v_resolution;
  END IF;

  -- 4. Core PDP snapshot returns standalone archived product forced out-of-stock,
  --    zeros active condition-offer stock, and strips saved schema_markup offers.
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'tecno-spark-slim'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'found'
    OR v_core.product_data->>'status' IS DISTINCT FROM 'archived'
    OR (v_core.product_data->>'manage_stock')::boolean IS DISTINCT FROM true
    OR (v_core.product_data->>'has_publication_history')::boolean IS DISTINCT FROM true
    OR (v_core.product_data->>'stock')::integer IS DISTINCT FROM 0
    OR (v_core.product_data->>'stock_quantity')::integer IS DISTINCT FROM 0
    OR v_core.product_data->>'effective_policy' IS DISTINCT FROM 'off'
    OR (v_core.product_data->'product_variants'->0->>'stock_quantity')::integer IS DISTINCT FROM 0
    OR (v_core.product_data->'product_offers'->0->>'stock_quantity')::integer IS DISTINCT FROM 0
    OR ((v_core.product_data->'schema_markup') ? 'offers') IS DISTINCT FROM false
    OR v_core.product_data->'schema_markup'->'brand'->>'name' IS DISTINCT FROM 'Tecno'
  THEN
    RAISE EXCEPTION 'standalone archived PDP core snapshot mismatch: %', v_core;
  END IF;

  -- 5. Consolidated archived child still redirects to active parent.
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'archived-consolidated-child'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'redirect'
    OR v_core.product_data->>'slug' IS DISTINCT FROM 'active-parent-phone'
  THEN
    RAISE EXCEPTION 'archived child redirect broken: %', v_core;
  END IF;

  -- 6. Archived child with blank-slug parent and standalone draft still return not_found.
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'archived-child-blank-parent'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'broken archived child unexpectedly resolved: %', v_core;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'draft-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'standalone draft unexpectedly resolved in PDP core: %', v_core;
  END IF;

  -- 7. Unpublished platform-admin storefront remains excluded from archived PDP recovery
  --    across both preflight and core v2 snapshots.
  SELECT * INTO v_preflight
  FROM public.get_storefront_pdp_preflight(
    'unpublished-admin-archived-fixture',
    'unpublished-admin-archived-phone'
  );
  IF v_preflight.storefront_status IS DISTINCT FROM 'unpublished'
    OR v_preflight.present IS DISTINCT FROM false
  THEN
    RAISE EXCEPTION 'unpublished admin preflight mismatch: %', v_preflight;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    '4d19ab10-0000-4000-8000-000000000911'::uuid,
    'unpublished-admin-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'unpublished admin archived product unexpectedly resolved in PDP core: %', v_core;
  END IF;

  -- 8. Non-v4 UUID (UUIDv7) lookups agree across slug-resolution, preflight, and core v2.
  SELECT * INTO v_resolution
  FROM public.get_merchant_product_slug_resolution(
    v_merchant_id,
    '0193c4d0-0000-7000-8000-000000000913'
  );
  IF v_resolution.present IS DISTINCT FROM true
    OR v_resolution.redirect_product_id IS NOT NULL
  THEN
    RAISE EXCEPTION 'UUIDv7 slug resolution mismatch: %', v_resolution;
  END IF;

  SELECT * INTO v_preflight
  FROM public.get_storefront_pdp_preflight(
    'standalone-archived-pdp-fixture',
    '0193c4d0-0000-7000-8000-000000000913'
  );
  IF v_preflight.present IS DISTINCT FROM true
    OR v_preflight.match_kind IS DISTINCT FROM 'active'
    OR v_preflight.product_slug IS DISTINCT FROM 'uuidv7-archived-phone'
  THEN
    RAISE EXCEPTION 'UUIDv7 preflight mismatch: %', v_preflight;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    '0193c4d0-0000-7000-8000-000000000913'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'found'
    OR v_core.product_data->>'slug' IS DISTINCT FROM 'uuidv7-archived-phone'
    OR (v_core.product_data->>'stock')::integer IS DISTINCT FROM 0
  THEN
    RAISE EXCEPTION 'UUIDv7 PDP core lookup mismatch: %', v_core;
  END IF;

  -- 9. Never-published archived SKUs (direct-archived imports and draft->archived
  --    transitions without ever reaching `active`) remain hidden across preflight,
  --    slug-resolution, and PDP core v2.
  SELECT * INTO v_preflight
  FROM public.get_storefront_pdp_preflight(
    'standalone-archived-pdp-fixture',
    'never-published-archived-phone'
  );
  IF v_preflight.present IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'direct-archived never-published SKU leaked in preflight: %', v_preflight;
  END IF;

  SELECT * INTO v_resolution
  FROM public.get_merchant_product_slug_resolution(
    v_merchant_id,
    'never-published-archived-phone'
  );
  IF v_resolution.present IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'direct-archived never-published SKU leaked in slug resolution: %', v_resolution;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'never-published-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'direct-archived never-published SKU leaked in PDP core: %', v_core;
  END IF;

  SELECT * INTO v_preflight
  FROM public.get_storefront_pdp_preflight(
    'standalone-archived-pdp-fixture',
    'draft-then-archived-phone'
  );
  IF v_preflight.present IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'draft->archived never-published SKU leaked in preflight: %', v_preflight;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'draft-then-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'draft->archived never-published SKU leaked in PDP core: %', v_core;
  END IF;

  -- 10. Pre-migration backfill strictly gates out archived rows (even if feed-prep
  --     images exist), admitting only proven `active` rows on published storefronts,
  --     and `active -> draft -> archived` clears history so draft opt-out holds.
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'backfill-evidenced-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'pre-migration archived feed-prep SKU leaked in PDP core: %', v_core;
  END IF;

  SELECT * INTO v_preflight
  FROM public.get_storefront_pdp_preflight(
    'standalone-archived-pdp-fixture',
    'active-then-draft-archived-phone'
  );
  IF v_preflight.present IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'active->draft->archived opt-out SKU leaked in preflight: %', v_preflight;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'active-then-draft-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'active->draft->archived opt-out SKU leaked in PDP core: %', v_core;
  END IF;

  -- Active product on an unpublished platform-admin store resolves for preview
  -- with verified `has_publication_history = false` (not hardcoded true).
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    '4d19ab10-0000-4000-8000-000000000911'::uuid,
    'unpublished-admin-active-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'found'
    OR (v_core.product_data->>'has_publication_history')::boolean IS DISTINCT FROM false
  THEN
    RAISE EXCEPTION 'unpublished admin active product reported false publication history: %', v_core;
  END IF;

  -- 11. Active merchant reassignment updates publication history to the new owner,
  --     while non-active merchant reassignment forfeits recovery until published.
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    '4d19ab10-0000-4000-8000-000000000916'::uuid,
    'reassigned-active-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'found' THEN
    RAISE EXCEPTION 'active merchant reassignment lost archived PDP recovery: %', v_core;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_merchant_id,
    'reassigned-active-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'reassigned SKU unexpectedly resolved under old merchant: %', v_core;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    '4d19ab10-0000-4000-8000-000000000916'::uuid,
    'reassigned-forfeit-archived-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'non-active reassigned SKU unexpectedly retained recovery: %', v_core;
  END IF;

  -- 12. A SKU activated and archived before its store ever published remains hidden
  --     after the store later publishes, whereas an active SKU present when the store
  --     flips `is_published = true` records history and recovers once archived.
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    '4d19ab10-0000-4000-8000-000000000920'::uuid,
    'archived-before-store-publish-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'SKU archived while store was unpublished leaked after store launch: %', v_core;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    '4d19ab10-0000-4000-8000-000000000920'::uuid,
    'active-when-store-published-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'found'
    OR (v_core.product_data->>'has_publication_history')::boolean IS DISTINCT FROM true
  THEN
    RAISE EXCEPTION 'SKU active when store published lost archived PDP recovery: %', v_core;
  END IF;
END;
$assertions$;

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

DO $republish_cycle$
DECLARE
  v_cycle_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000920';
  v_archived_before_unpublish_id constant uuid := '4d19ab10-0000-4000-8000-000000000930';
  v_archived_while_private_id constant uuid := '4d19ab10-0000-4000-8000-000000000931';
  v_active_on_republish_id constant uuid := '4d19ab10-0000-4000-8000-000000000932';
BEGIN
  INSERT INTO public.products (
    id, merchant_id, name, slug, price, status, stock, stock_quantity, manage_stock
  ) VALUES
    (
      v_archived_before_unpublish_id,
      v_cycle_merchant_id,
      'Archived Before Unpublish Phone',
      'archived-before-unpublish-phone',
      205000,
      'active',
      2,
      2,
      true
    ),
    (
      v_archived_while_private_id,
      v_cycle_merchant_id,
      'Archived While Unpublished Phone',
      'archived-while-unpublished-phone',
      210000,
      'active',
      2,
      2,
      true
    ),
    (
      v_active_on_republish_id,
      v_cycle_merchant_id,
      'Still Active On Republish Phone',
      'still-active-on-republish-phone',
      240000,
      'active',
      3,
      3,
      true
    );

  -- Archive one SKU while the storefront is still published (`is_published = true`).
  UPDATE public.products
  SET status = 'archived'
  WHERE id = v_archived_before_unpublish_id;

  -- Unpublish the store (`true -> false`), archive another SKU while private, then republish.
  UPDATE public.merchants
  SET is_published = false
  WHERE id = v_cycle_merchant_id;

  UPDATE public.products
  SET status = 'archived'
  WHERE id = v_archived_while_private_id;

  UPDATE public.merchants
  SET is_published = true
  WHERE id = v_cycle_merchant_id;

  UPDATE public.products
  SET status = 'archived'
  WHERE id = v_active_on_republish_id;
END;
$republish_cycle$;

SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);

DO $republish_assertions$
DECLARE
  v_cycle_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000920';
  v_core record;
  v_sitemap_slugs text[];
BEGIN
  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_cycle_merchant_id,
    'archived-before-unpublish-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'found'
    OR (v_core.product_data->>'has_publication_history')::boolean IS DISTINCT FROM true
  THEN
    RAISE EXCEPTION 'SKU published and archived before unpublish lost recovery after republish: %', v_core;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_cycle_merchant_id,
    'archived-while-unpublished-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'not_found'
    OR v_core.product_data IS NOT NULL
  THEN
    RAISE EXCEPTION 'SKU archived while store was unpublished resurrected on republish: %', v_core;
  END IF;

  SELECT * INTO v_core
  FROM public.get_storefront_pdp_core_v2(
    v_cycle_merchant_id,
    'still-active-on-republish-phone'
  );
  IF v_core.resolution_status IS DISTINCT FROM 'found'
    OR (v_core.product_data->>'has_publication_history')::boolean IS DISTINCT FROM true
  THEN
    RAISE EXCEPTION 'SKU still active at republication lost archived PDP recovery: %', v_core;
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(s.slug ORDER BY s.id), ARRAY[]::text[])
  INTO v_sitemap_slugs
  FROM public.get_storefront_ever_published_archived_sitemap_products(
    v_cycle_merchant_id,
    50,
    0
  ) AS s;
  IF NOT ('archived-before-unpublish-phone' = ANY(v_sitemap_slugs))
    OR NOT ('still-active-on-republish-phone' = ANY(v_sitemap_slugs))
    OR ('archived-while-unpublished-phone' = ANY(v_sitemap_slugs))
  THEN
    RAISE EXCEPTION 'archived sitemap RPC mismatched ever-published set: %', v_sitemap_slugs;
  END IF;
END;
$republish_assertions$;

ROLLBACK;
