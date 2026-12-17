-- The public review form accepts an email and order ID. Neither proves authorship.
-- Only an authenticated purchase below can create this private association.
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE IF NOT EXISTS private.storefront_rating_authors (
  user_id uuid NOT NULL,
  merchant_id uuid NOT NULL,
  product_id uuid NOT NULL,
  review_id uuid NOT NULL UNIQUE REFERENCES public.product_reviews(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, merchant_id, product_id)
);
ALTER TABLE private.storefront_rating_authors ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS block_direct_rating_authorship ON private.storefront_rating_authors;
CREATE POLICY block_direct_rating_authorship ON private.storefront_rating_authors
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON private.storefront_rating_authors FROM PUBLIC, anon, authenticated, service_role;

-- A customer cannot SELECT pending public.product_reviews under storefront RLS.
-- Project only the buyer's own rating fields. Never match on a supplied email.
CREATE OR REPLACE FUNCTION public.my_storefront_ratings(p_merchant_id uuid, p_customer_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'product_id', r.product_id, 'rating', r.rating,
    'created_at', r.created_at, 'status', r.status
  ) ORDER BY r.created_at DESC), '[]'::jsonb)
  FROM private.storefront_rating_authors a
  JOIN public.product_reviews r ON r.id = a.review_id
    AND r.merchant_id = a.merchant_id AND r.product_id = a.product_id
  JOIN public.orders o ON o.id = r.order_id AND o.merchant_id = a.merchant_id
  JOIN public.customers c ON c.id = o.customer_id AND c.merchant_id = a.merchant_id
  WHERE a.user_id = (SELECT auth.uid()) AND a.merchant_id = p_merchant_id
    AND c.user_id = a.user_id AND c.id = p_customer_id
$$;
REVOKE ALL ON FUNCTION public.my_storefront_ratings(uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.my_storefront_ratings(uuid, uuid) TO authenticated;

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
  SELECT o.id, c.email INTO purchase, address
  FROM public.customers c
  JOIN public.merchants m ON m.id = c.merchant_id AND m.template_id = 'ogabassey'
  JOIN public.orders o ON o.customer_id = c.id AND o.merchant_id = c.merchant_id
  JOIN public.order_items oi ON oi.order_id = o.id
  JOIN public.products p ON p.id = oi.product_id AND p.merchant_id = o.merchant_id
  WHERE c.id = p_customer_id AND c.user_id = buyer AND c.merchant_id = p_merchant_id
    AND p.id = p_product_id AND o.payment_status = 'paid' AND o.shipping_status = 'delivered'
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
