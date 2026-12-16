-- Least-privilege storefront product review submission RPC.
-- Fixes guest-checkout RLS blocking verified-purchase lookup, duplicate checks,
-- and INSERT ... RETURNING on pending reviews, while closing direct table
-- INSERT forgery of approved/verified reviews via PostgREST.

CREATE INDEX IF NOT EXISTS idx_product_reviews_product_email_lower
  ON public.product_reviews (product_id, lower(btrim(customer_email)));

DROP POLICY IF EXISTS "Anyone can submit reviews" ON public.product_reviews;
REVOKE INSERT ON TABLE public.product_reviews FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_storefront_product_review(
  p_product_id uuid,
  p_customer_email text,
  p_rating integer,
  p_merchant_id uuid DEFAULT NULL,
  p_order_id uuid DEFAULT NULL,
  p_customer_name text DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_body text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text;
  v_customer_name text;
  v_title text;
  v_body text;
  v_merchant_id uuid;
  v_product_name text;
  v_parent_product_id uuid;
  v_matched_order_id uuid;
  v_verified_purchase boolean := false;
  v_review record;
BEGIN
  v_email := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_customer_email, '')));
  v_customer_name := pg_catalog.nullif(pg_catalog.btrim(COALESCE(p_customer_name, '')), '');
  v_title := pg_catalog.nullif(pg_catalog.btrim(COALESCE(p_title, '')), '');
  v_body := pg_catalog.nullif(pg_catalog.btrim(COALESCE(p_body, '')), '');

  IF p_product_id IS NULL
     OR v_email = ''
     OR pg_catalog.char_length(v_email) > 254
     OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     OR p_rating IS NULL
     OR p_rating < 1
     OR p_rating > 5
     OR (v_customer_name IS NOT NULL AND pg_catalog.char_length(v_customer_name) > 100)
     OR (v_title IS NOT NULL AND pg_catalog.char_length(v_title) > 200)
     OR (v_body IS NOT NULL AND pg_catalog.char_length(v_body) > 5000)
  THEN
    RETURN pg_catalog.jsonb_build_object(
      'code', 'invalid_input',
      'error', 'Invalid review input'
    );
  END IF;

  SELECT p.merchant_id, p.name, p.parent_product_id
  INTO v_merchant_id, v_product_name, v_parent_product_id
  FROM public.products AS p
  JOIN public.merchants AS m ON m.id = p.merchant_id
  WHERE p.id = p_product_id
    AND m.is_published IS TRUE
    AND (
      p.status = 'active'
      OR (
        p.status = 'archived'
        AND EXISTS (
          SELECT 1
          FROM public.product_publication_history AS pub
          WHERE pub.product_id = p.id
            AND pub.merchant_id = p.merchant_id
        )
      )
    );

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'code', 'product_not_found',
      'error', 'Product not found'
    );
  END IF;

  IF p_merchant_id IS NOT NULL AND p_merchant_id <> v_merchant_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'code', 'merchant_mismatch',
      'error', 'Invalid merchant for product'
    );
  END IF;

  -- Serialize concurrent submissions for the same (product_id, normalized_email)
  -- inside this transaction so duplicate checks cannot race.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('review:' || p_product_id::text),
    pg_catalog.hashtext(v_email)
  );

  IF EXISTS (
    SELECT 1
    FROM public.product_reviews AS pr
    WHERE pr.product_id = p_product_id
      AND pg_catalog.lower(pg_catalog.btrim(pr.customer_email)) = v_email
  ) THEN
    RETURN pg_catalog.jsonb_build_object(
      'code', 'duplicate_review',
      'error', 'You have already reviewed this product'
    );
  END IF;

  SELECT o.id
  INTO v_matched_order_id
  FROM public.orders AS o
  WHERE o.merchant_id = v_merchant_id
    AND o.customer_email IS NOT NULL
    AND pg_catalog.lower(pg_catalog.btrim(o.customer_email)) = v_email
    AND (
      o.payment_status = 'paid'
      OR o.shipping_status IN ('delivered', 'completed')
    )
    AND COALESCE(o.shipping_status, '') NOT IN ('cancelled', 'canceled', 'returned')
    AND EXISTS (
      SELECT 1
      FROM public.order_items AS oi
      WHERE oi.order_id = o.id
        AND (
          oi.product_id = p_product_id
          OR (v_parent_product_id IS NOT NULL AND oi.product_id = v_parent_product_id)
          OR EXISTS (
            SELECT 1
            FROM public.products AS child
            WHERE child.id = oi.product_id
              AND child.merchant_id = v_merchant_id
              AND child.parent_product_id = p_product_id
          )
        )
    )
  ORDER BY
    (p_order_id IS NOT NULL AND o.id = p_order_id) DESC,
    (o.shipping_status IN ('delivered', 'completed')) DESC,
    o.created_at DESC NULLS LAST
  LIMIT 1;

  IF v_matched_order_id IS NOT NULL THEN
    v_verified_purchase := true;
  END IF;

  INSERT INTO public.product_reviews (
    product_id,
    merchant_id,
    order_id,
    customer_email,
    customer_name,
    rating,
    title,
    body,
    status,
    verified_purchase
  )
  VALUES (
    p_product_id,
    v_merchant_id,
    v_matched_order_id,
    v_email,
    v_customer_name,
    p_rating,
    v_title,
    v_body,
    'pending',
    v_verified_purchase
  )
  RETURNING
    id,
    product_id,
    merchant_id,
    customer_name,
    rating,
    title,
    body,
    status,
    verified_purchase,
    created_at
  INTO v_review;

  RETURN pg_catalog.jsonb_build_object(
    'code', 'created',
    'merchant_id', v_merchant_id,
    'product_name', COALESCE(v_product_name, 'Product'),
    'review', pg_catalog.jsonb_build_object(
      'id', v_review.id,
      'product_id', v_review.product_id,
      'merchant_id', v_review.merchant_id,
      'customer_name', v_review.customer_name,
      'rating', v_review.rating,
      'title', v_review.title,
      'body', v_review.body,
      'status', v_review.status,
      'verified_purchase', v_review.verified_purchase,
      'created_at', v_review.created_at
    )
  );
END;
$$;

ALTER FUNCTION public.submit_storefront_product_review(
  uuid, text, integer, uuid, uuid, text, text, text
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.submit_storefront_product_review(
  uuid, text, integer, uuid, uuid, text, text, text
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.submit_storefront_product_review(
  uuid, text, integer, uuid, uuid, text, text, text
) TO anon, authenticated, service_role;
