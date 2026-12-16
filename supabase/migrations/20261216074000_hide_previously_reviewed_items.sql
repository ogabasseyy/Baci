CREATE OR REPLACE FUNCTION public.my_storefront_ratings(p_merchant_id uuid, p_customer_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH receipts AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'product_id', r.product_id, 'rating', r.rating,
    'created_at', r.created_at, 'status', r.status
  ) ORDER BY r.created_at DESC), '[]'::jsonb) AS entries
  FROM private.storefront_rating_authors a
  JOIN public.product_reviews r ON r.id = a.review_id
    AND r.merchant_id = a.merchant_id AND r.product_id = a.product_id
  JOIN public.orders o ON o.id = r.order_id AND o.merchant_id = a.merchant_id
  JOIN public.customers c ON c.id = o.customer_id AND c.merchant_id = a.merchant_id
  WHERE a.user_id = (SELECT auth.uid()) AND a.merchant_id = p_merchant_id
    AND c.user_id = a.user_id AND c.id = p_customer_id
  ), blocked AS (
    -- A match to a public submission only hides a product the caller has
    -- already purchased. No review attributes or authorship are inferred.
    SELECT DISTINCT oi.product_id
    FROM public.customers c
    JOIN public.merchants m ON m.id = c.merchant_id AND m.template_id = 'ogabassey'
    JOIN public.orders o ON o.customer_id = c.id AND o.merchant_id = c.merchant_id
    JOIN public.order_items oi ON oi.order_id = o.id
    JOIN public.products p ON p.id = oi.product_id AND p.merchant_id = o.merchant_id
    JOIN public.product_reviews r ON r.product_id = oi.product_id
      AND r.merchant_id = c.merchant_id AND lower(btrim(r.customer_email)) = lower(btrim(c.email))
    WHERE c.user_id = (SELECT auth.uid()) AND c.id = p_customer_id AND c.merchant_id = p_merchant_id
      AND nullif(btrim(c.email), '') IS NOT NULL
      AND lower(regexp_replace(o.payment_status::text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = 'paid'
      AND lower(regexp_replace(o.shipping_status::text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = 'delivered'
      AND NOT EXISTS (
        SELECT 1 FROM private.storefront_rating_authors a
        WHERE a.user_id = c.user_id AND a.merchant_id = c.merchant_id AND a.product_id = oi.product_id
      )
  )
  SELECT entries || coalesce((
    SELECT jsonb_agg(jsonb_build_object('already_reviewed',true,'product_id',product_id) ORDER BY product_id)
    FROM blocked
  ), '[]'::jsonb) FROM receipts
$$;
REVOKE ALL ON FUNCTION public.my_storefront_ratings(uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.my_storefront_ratings(uuid, uuid) TO authenticated;

-- Match normalized storefront order statuses and prevent legacy duplicates.
CREATE OR REPLACE FUNCTION public.rate_delivered_product(
  p_merchant_id uuid, p_customer_id uuid, p_product_id uuid, p_rating integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  buyer uuid := auth.uid();
  purchase uuid;
  address text;
  review_key uuid;
  result jsonb;
BEGIN
  IF buyer IS NULL OR p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN
    RETURN NULL;
  END IF;
  SELECT o.id, lower(btrim(c.email)) INTO purchase, address
  FROM public.customers c
  JOIN public.merchants m ON m.id = c.merchant_id AND m.template_id = 'ogabassey'
  JOIN public.orders o ON o.customer_id = c.id AND o.merchant_id = c.merchant_id
  JOIN public.order_items oi ON oi.order_id = o.id
  JOIN public.products p ON p.id = oi.product_id AND p.merchant_id = o.merchant_id
  WHERE c.id = p_customer_id AND c.user_id = buyer AND c.merchant_id = p_merchant_id
    AND p.id = p_product_id
    AND lower(regexp_replace(o.payment_status::text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = 'paid'
    AND lower(regexp_replace(o.shipping_status::text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = 'delivered'
  ORDER BY o.created_at DESC, o.id DESC LIMIT 1;
  IF purchase IS NULL OR nullif(btrim(address), '') IS NULL THEN
    RETURN NULL;
  END IF;

  -- Serialize double clicks and return the same receipt after a lost response.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    buyer::text || ':' || p_merchant_id::text || ':' || p_product_id::text, 0));
  SELECT a.review_id INTO review_key FROM private.storefront_rating_authors a
  WHERE a.user_id = buyer AND a.merchant_id = p_merchant_id AND a.product_id = p_product_id;
  IF review_key IS NULL THEN
    -- The public form has no authenticated authorship record. An email
    -- match can prevent a second rating, never establish ownership.
    IF EXISTS (
      SELECT 1 FROM public.product_reviews prior
      WHERE prior.merchant_id = p_merchant_id AND prior.product_id = p_product_id
        AND lower(btrim(prior.customer_email)) = address
    ) THEN
      RETURN jsonb_build_object('already_reviewed', true, 'product_id', p_product_id);
    END IF;
    INSERT INTO public.product_reviews
      (product_id, merchant_id, order_id, customer_email, customer_name, rating, status, verified_purchase)
    VALUES
      (p_product_id, p_merchant_id, purchase, address, 'Verified buyer', p_rating, 'pending', true)
    RETURNING id INTO review_key;
    INSERT INTO private.storefront_rating_authors(user_id, merchant_id, product_id, review_id)
    VALUES (buyer, p_merchant_id, p_product_id, review_key);
  END IF;
  SELECT jsonb_build_object('id', r.id, 'product_id', r.product_id, 'rating', r.rating,
    'created_at', r.created_at, 'status', r.status) INTO result
  FROM public.product_reviews r
  JOIN public.orders o ON o.id = r.order_id AND o.merchant_id = r.merchant_id
  WHERE r.id = review_key AND r.product_id = p_product_id AND r.merchant_id = p_merchant_id
    AND o.customer_id = p_customer_id AND r.rating = p_rating;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.rate_delivered_product(uuid, uuid, uuid, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.rate_delivered_product(uuid, uuid, uuid, integer) TO authenticated;
