-- =============================================
-- REGRESSION TEST: storefront verified product review submission RPC
--   Verifies:
--   1. Direct `anon`/`authenticated` table INSERT on `product_reviews` is revoked.
--   2. Anonymous callers knowing a buyer's email CANNOT obtain `verified_purchase = true`,
--      CANNOT query `orders` as a purchase oracle, and CANNOT block the real buyer
--      from subsequently submitting a verified purchase review.
--   3. Guest buyers holding the order-scoped HMAC review token (`p_review_token`)
--      receive `verified_purchase = true` and `order_id` linkage, while forged/missing
--      tokens are rejected with `invalid_review_proof`.
--   4. Authenticated buyers (`auth.uid()`) resolve `verified_purchase = true` across
--      active and ever-published archived SKUs without needing a link token.
--   5. Never-published archived SKUs, unpublished merchants, and mismatched
--      `merchant_id` inputs are rejected.
--
-- USAGE:
--   psql $DATABASE_URL -v ON_ERROR_STOP=1 -f supabase/migrations/tests/storefront_verified_product_review_submission.sql
-- =============================================

BEGIN;

-- Only the fixture owner seeds Auth. The API roles cannot write auth.users.
INSERT INTO auth.users (
  id, email, encrypted_password, email_confirmed_at, created_at, updated_at
)
VALUES (
  '9f110000-0000-4000-8000-000000000031', 'pixel.buyer@example.com', 'x', now(), now(), now()
);

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '', true);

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
    id, merchant_id, order_number, total, customer_email, customer_name,
    payment_status, shipping_status, tracking_token
  )
  VALUES
    (v_order_a, v_merchant_id, 'REV-ORD-001', 650000, 'Guest.Buyer@Example.com', 'Guest Buyer', 'paid', 'delivered', 'secret-track-tok-001'),
    (v_order_archived, v_merchant_id, 'REV-ORD-002', 580000, 'Pixel.Buyer@Example.com', 'Pixel Buyer', 'paid', 'delivered', 'secret-track-tok-002');

  INSERT INTO public.order_items (order_id, product_id, name, price, quantity)
  VALUES
    (v_order_a, v_product_a, 'iPhone 13', 650000, 1),
    (v_order_archived, v_ever_published_archived, 'Sold Out Pixel 8', 580000, 1);
END;
$$;

-- Switch to guest (`anon`) role.
SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '', true);

DO $$
DECLARE
  v_result jsonb;
  v_order_a uuid := '9f110000-0000-4000-8000-000000000021';
  v_valid_token_a text;
BEGIN
  -- 1. Direct table INSERT by anon/authenticated must be revoked.
  IF pg_catalog.has_table_privilege('anon', 'public.product_reviews', 'INSERT') THEN
    RAISE EXCEPTION 'anon must not have direct INSERT privilege on public.product_reviews';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated', 'public.product_reviews', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated must not have direct INSERT privilege on public.product_reviews';
  END IF;

  -- 2. Anonymous caller knowing a real buyer's email WITHOUT buyer proof gets
  --    verified_purchase = false (no purchase oracle, no impersonation) and
  --    does NOT lock out the real buyer later.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000011',
    'guest.buyer@example.com',
    1,
    NULL,
    NULL,
    'Spoofer',
    'Spoof attempt',
    'No proof provided.'
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'created', 'unverified submission must return created';
  ASSERT (v_result->'review'->>'verified_purchase')::boolean IS FALSE,
    'anonymous caller without buyer proof must never receive verified_purchase=true';

  -- 3. Bare order_id without token or forged token as anon is rejected with invalid_review_proof.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000011',
    'guest.buyer@example.com',
    5,
    NULL,
    v_order_a
  )
  INTO v_result;
  ASSERT v_result->>'code' = 'invalid_review_proof',
    'bare p_order_id without buyer proof must be rejected';

  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000011',
    'guest.buyer@example.com',
    5,
    NULL,
    v_order_a,
    'Guest Buyer',
    'Forged token',
    'Bad HMAC',
    repeat('a', 64)
  )
  INTO v_result;
  ASSERT v_result->>'code' = 'invalid_review_proof',
    'forged p_review_token must be rejected';

  -- 4. Real guest buyer holding valid order-scoped HMAC review token succeeds
  --    with verified_purchase=true even after the earlier unverified spoof!
  v_valid_token_a := pg_catalog.encode(
    extensions.hmac(
      pg_catalog.convert_to('baci-product-review:v1:' || v_order_a::text, 'UTF8'),
      pg_catalog.convert_to('secret-track-tok-001', 'UTF8'),
      'sha256'
    ),
    'hex'
  );

  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000011',
    '  guest.buyer@example.com ',
    5,
    NULL,
    v_order_a,
    'Guest Buyer',
    'Fast delivery',
    'Genuine phone, battery health 100%.',
    v_valid_token_a
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'created', 'expected created code for token-verified guest review';
  ASSERT (v_result->'review'->>'verified_purchase')::boolean IS TRUE,
    'token-verified guest buyer must be marked verified_purchase=true';
  ASSERT v_result->'review'->>'status' = 'pending', 'new review must start in pending status';
  ASSERT NOT (v_result->'review' ? 'customer_email'), 'public RPC payload must omit customer_email';
  ASSERT NOT (v_result->'review' ? 'order_id'), 'public RPC payload must omit order_id';

  -- 5. Case-insensitive duplicate verified submission returns duplicate_review (409).
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000011',
    'GUEST.BUYER@EXAMPLE.COM',
    4,
    NULL,
    v_order_a,
    'Guest Buyer',
    NULL,
    NULL,
    v_valid_token_a
  )
  INTO v_result;
  ASSERT v_result->>'code' = 'duplicate_review',
    'case-insensitive verified duplicate must be rejected';

  -- 6. Never-published archived SKU, mismatched merchant_id, and unpublished merchant are rejected.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000015',
    'someone@example.com',
    5
  )
  INTO v_result;
  ASSERT v_result->>'code' = 'product_not_found',
    'never-published archived SKU must return product_not_found';

  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000012',
    'another@example.com',
    5,
    '9f110000-0000-4000-8000-000000000002'
  )
  INTO v_result;
  ASSERT v_result->>'code' = 'merchant_mismatch', 'mismatched merchant_id must be rejected';

  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000013',
    'another@example.com',
    5
  )
  INTO v_result;
  ASSERT v_result->>'code' = 'product_not_found', 'unpublished merchant product must return product_not_found';
END;
$$;

-- Switch to authenticated buyer role (`auth.uid()` = v_auth_buyer_user_id).
SET LOCAL ROLE authenticated;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
SELECT pg_catalog.set_config(
  'request.jwt.claim.sub',
  '9f110000-0000-4000-8000-000000000031',
  true
);

DO $$
DECLARE
  v_result jsonb;
BEGIN
  -- 7. Authenticated buyer with confirmed email resolves verified_purchase=true
  --    on ever-published archived SKU without needing a delivery-link token.
  SELECT public.submit_storefront_product_review(
    '9f110000-0000-4000-8000-000000000014',
    'pixel.buyer@example.com',
    5,
    NULL,
    NULL,
    'Pixel Buyer',
    'Worth every naira',
    'Bought the last unit in stock!'
  )
  INTO v_result;

  ASSERT v_result->>'code' = 'created', 'ever-published archived SKU must remain reviewable';
  ASSERT (v_result->'review'->>'verified_purchase')::boolean IS TRUE,
    'authenticated buyer must resolve verified_purchase=true';
END;
$$;

-- Verify stored order_id linkages as service_role.
SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claim.sub', '', true);

DO $$
DECLARE
  v_unverified_order_a uuid;
  v_stored_order_a uuid;
  v_stored_order_archived uuid;
BEGIN
  SELECT pr.order_id
  INTO v_unverified_order_a
  FROM public.product_reviews AS pr
  WHERE pr.product_id = '9f110000-0000-4000-8000-000000000011'
    AND pr.customer_email = 'guest.buyer@example.com'
    AND pr.verified_purchase IS FALSE;

  ASSERT v_unverified_order_a IS NULL,
    'unverified anonymous review must never link an order_id';

  SELECT pr.order_id
  INTO v_stored_order_a
  FROM public.product_reviews AS pr
  WHERE pr.product_id = '9f110000-0000-4000-8000-000000000011'
    AND pr.customer_email = 'guest.buyer@example.com'
    AND pr.verified_purchase IS TRUE;

  ASSERT v_stored_order_a = '9f110000-0000-4000-8000-000000000021',
    'token-verified guest purchase must persist matched order_id';

  SELECT pr.order_id
  INTO v_stored_order_archived
  FROM public.product_reviews AS pr
  WHERE pr.product_id = '9f110000-0000-4000-8000-000000000014'
    AND pr.customer_email = 'pixel.buyer@example.com'
    AND pr.verified_purchase IS TRUE;

  ASSERT v_stored_order_archived = '9f110000-0000-4000-8000-000000000022',
    'authenticated buyer review must persist matched order_id';
END;
$$;

ROLLBACK;
