-- =============================================
-- REGRESSION TEST: storefront verified product review submission RPC
--   Verifies guest-checkout (`anon`) review submission resolves verified
--   purchases across `orders` + `order_items` (including fallback when
--   `p_order_id` is stale), enforces case-insensitive duplicate prevention,
--   permits previously-published `archived` SKUs (`product_publication_history`)
--   while rejecting never-published `archived` feed-prep rows, unpublished
--   merchants, and mismatched merchant IDs, omits PII (`customer_email`,
--   `order_id`) from public return payloads, and blocks direct
--   `anon`/`authenticated` table INSERT forgery on `public.product_reviews`.
--
-- USAGE:
--   psql $DATABASE_URL -v ON_ERROR_STOP=1 -f supabase/migrations/tests/storefront_verified_product_review_submission.sql
-- =============================================

BEGIN;

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_merchant_id uuid := '9f110000-0000-4000-8000-000000000001';
  v_unpublished_merchant_id uuid := '9f110000-0000-4000-8000-000000000002';
  v_product_a uuid := '9f110000-0000-4000-8000-000000000011';
  v_product_b uuid := '9f110000-0000-4000-8000-000000000012';
  v_unpublished_product uuid := '9f110000-0000-4000-8000-000000000013';
  v_ever_published_archived uuid := '9f110000-0000-4000-8000-000000000014';
  v_never_published_archived uuid := '9f110000-0000-4000-8000-000000000015';
  v_order_a uuid := '9f110000-0000-4000-8000-000000000021';
  v_order_archived uuid := '9f110000-0000-4000-8000-000000000022';
BEGIN
  INSERT INTO public.merchants (id, email, business_name, slug, is_published)
  VALUES
    (v_merchant_id, 'review-rpc-published@example.com', 'Published Store', 'published-review-store', true),
    (v_unpublished_merchant_id, 'review-rpc-draft@example.com', 'Draft Store', 'draft-review-store', false);

  -- v_ever_published_archived starts 'active' on a published merchant so the
  -- publication-history trigger records it, then transitions to 'archived'.
  -- v_never_published_archived is inserted directly as 'archived' (no history).
  INSERT INTO public.products (id, merchant_id, name, price, status)
  VALUES
    (v_product_a, v_merchant_id, 'iPhone 13', 650000, 'active'),
    (v_product_b, v_merchant_id, 'Galaxy S24', 950000, 'active'),
    (v_unpublished_product, v_unpublished_merchant_id, 'Hidden Device', 500000, 'active'),
    (v_ever_published_archived, v_merchant_id, 'Sold Out Pixel 8', 580000, 'active'),
    (v_never_published_archived, v_merchant_id, 'Feed Prep Artifact', 420000, 'archived');

  UPDATE public.products
  SET status = 'archived'
  WHERE id = v_ever_published_archived;

  INSERT INTO public.orders (
    id, merchant_id, order_number, total, customer_email, customer_name, payment_status, shipping_status
  )
  VALUES
    (v_order_a, v_merchant_id, 'REV-ORD-001', 650000, 'Guest.Buyer@Example.com', 'Guest Buyer', 'paid', 'delivered'),
    (v_order_archived, v_merchant_id, 'REV-ORD-002', 580000, 'Pixel.Buyer@Example.com', 'Pixel Buyer', 'paid', 'delivered');

  INSERT INTO public.order_items (order_id, product_id, name, price, quantity)
  VALUES
    (v_order_a, v_product_a, 'iPhone 13', 650000, 1),
    (v_order_archived, v_ever_published_archived, 'Sold Out Pixel 8', 580000, 1);
END;
$$;

-- Switch to guest (`anon`) role to prove guest-checkout reviews work end-to-end.
SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);

DO $$
DECLARE
  v_result jsonb;
  v_stale_order_id uuid := '9f110000-0000-4000-8000-000000000099';
BEGIN
  -- 1. Direct table INSERT by anon/authenticated must be revoked.
  IF pg_catalog.has_table_privilege('anon', 'public.product_reviews', 'INSERT') THEN
    RAISE EXCEPTION 'anon must not have direct INSERT privilege on public.product_reviews';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', 'public.product_reviews', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated must not have direct INSERT privilege on public.product_reviews';
  END IF;

  -- 2. Verified guest purchase resolves verified_purchase=true without leaking order_id or customer_email.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000011',
    '  guest.buyer@example.com ',
    5,
    NULL,
    '9f110000-0000-4000-8000-000000000021',
    'Guest Buyer',
    'Fast delivery',
    'Genuine phone, battery health 100%.'
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'created', 'expected created code for valid guest review';
  ASSERT (v_result->'review'->>'verified_purchase')::boolean IS TRUE, 'guest buyer must be marked verified_purchase';
  ASSERT v_result->'review'->>'status' = 'pending', 'new review must start in pending status';
  ASSERT NOT (v_result->'review' ? 'customer_email'), 'public RPC payload must omit customer_email';
  ASSERT NOT (v_result->'review' ? 'order_id'), 'public RPC payload must omit order_id';

  -- 3. Case-insensitive duplicate submission returns duplicate_review (409).
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000011',
    'GUEST.BUYER@EXAMPLE.COM',
    4
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'duplicate_review', 'case-insensitive duplicate must be rejected';

  -- 4. Previously-published archived SKU with a stale p_order_id still verifies
  --    purchase via fallback to the customer's real order for that product.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000014',
    'pixel.buyer@example.com',
    5,
    NULL,
    v_stale_order_id,
    'Pixel Buyer',
    'Worth every naira',
    'Bought the last unit in stock!'
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'created', 'ever-published archived SKU must remain reviewable';
  ASSERT (v_result->'review'->>'verified_purchase')::boolean IS TRUE,
    'stale p_order_id must still fall back to verified customer order';

  -- 5. Never-published archived SKU is rejected as product_not_found.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000015',
    'someone@example.com',
    5
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'product_not_found',
    'never-published archived SKU must return product_not_found';

  -- 6. Non-buyer review on active SKU succeeds with verified_purchase=false.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000012',
    'window.shopper@example.com',
    4,
    NULL,
    NULL,
    'Window Shopper',
    'Nice display',
    'Tried it in store.'
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'created', 'non-buyer review must succeed';
  ASSERT (v_result->'review'->>'verified_purchase')::boolean IS FALSE, 'non-buyer must have verified_purchase=false';

  -- 7. Mismatched caller merchant_id is rejected.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000012',
    'another@example.com',
    5,
    '9f110000-0000-4000-8000-000000000002'
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'merchant_mismatch', 'mismatched merchant_id must be rejected';

  -- 8. Unpublished merchant product is rejected as product_not_found.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000013',
    'another@example.com',
    5
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'product_not_found', 'unpublished merchant product must return product_not_found';
END;
$$;

-- Verify stored order_id linkages as service_role.
SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_stored_order_a uuid;
  v_stored_order_archived uuid;
BEGIN
  SELECT pr.order_id
  INTO v_stored_order_a
  FROM public.product_reviews AS pr
  WHERE pr.product_id = '9f110000-0000-4000-8000-000000000011'
    AND pr.customer_email = 'guest.buyer@example.com';

  ASSERT v_stored_order_a = '9f110000-0000-4000-8000-000000000021',
    'verified guest purchase must persist matched order_id';

  SELECT pr.order_id
  INTO v_stored_order_archived
  FROM public.product_reviews AS pr
  WHERE pr.product_id = '9f110000-0000-4000-8000-000000000014'
    AND pr.customer_email = 'pixel.buyer@example.com';

  ASSERT v_stored_order_archived = '9f110000-0000-4000-8000-000000000022',
    'stale p_order_id fallback must persist real verified order_id';
END;
$$;

ROLLBACK;
