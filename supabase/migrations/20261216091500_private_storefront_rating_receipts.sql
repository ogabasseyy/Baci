-- Purchase evidence stays in the private receipt even after moderation.
-- The public table requires a non-null customer_email. A signed-in rating
-- publishes only the generic buyer name and an empty address.
ALTER TABLE private.storefront_rating_authors
  ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_address text;
CREATE INDEX IF NOT EXISTS storefront_rating_order_idx ON private.storefront_rating_authors(order_id);
CREATE INDEX IF NOT EXISTS storefront_rating_address_idx
  ON private.storefront_rating_authors(merchant_id, product_id, review_address);

UPDATE private.storefront_rating_authors a
SET order_id=r.order_id, review_address=private.storefront_rating_address(r.customer_email)
FROM public.product_reviews r
WHERE r.id=a.review_id AND r.merchant_id=a.merchant_id AND r.product_id=a.product_id
  AND a.review_address IS NULL;

UPDATE public.product_reviews r SET order_id=NULL, customer_email=''
FROM private.storefront_rating_authors a
WHERE a.review_id=r.id AND r.merchant_id=a.merchant_id AND r.product_id=a.product_id
  AND (r.order_id IS NOT NULL OR r.customer_email<>'');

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
  JOIN public.orders o ON o.id = a.order_id AND o.merchant_id = a.merchant_id
  JOIN public.customers c ON c.id = o.customer_id AND c.merchant_id = a.merchant_id
  WHERE a.user_id = (SELECT auth.uid()) AND a.merchant_id = p_merchant_id
    AND c.user_id = a.user_id AND c.id = p_customer_id
  ), blocked AS (
    -- Only a moderated, published review can hide a product the caller has
    -- already purchased. No review attributes or authorship are inferred.
    SELECT DISTINCT oi.product_id
    FROM public.customers c
    JOIN public.merchants m ON m.id = c.merchant_id AND m.template_id = 'ogabassey'
    JOIN public.orders o ON o.customer_id = c.id AND o.merchant_id = c.merchant_id
    JOIN public.order_items oi ON oi.order_id = o.id
    JOIN public.products p ON p.id = oi.product_id AND p.merchant_id = o.merchant_id
    JOIN public.product_reviews r ON r.product_id = oi.product_id
      AND r.merchant_id = c.merchant_id AND r.status = 'approved'
      AND private.storefront_rating_address(r.customer_email) = private.storefront_rating_address(c.email)
    WHERE c.user_id = (SELECT auth.uid()) AND c.id = p_customer_id AND c.merchant_id = p_merchant_id
      AND nullif(private.storefront_rating_address(c.email), '') IS NOT NULL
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
  SELECT o.id, private.storefront_rating_address(c.email) INTO purchase, address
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
  IF purchase IS NULL OR nullif(address, '') IS NULL THEN
    RETURN NULL;
  END IF;

  -- Serialize double clicks and return the same receipt after a lost response.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    buyer::text || ':' || p_merchant_id::text || ':' || p_product_id::text, 0));
  SELECT a.review_id INTO review_key FROM private.storefront_rating_authors a
  WHERE a.user_id = buyer AND a.merchant_id = p_merchant_id AND a.product_id = p_product_id;
  IF review_key IS NULL THEN
    -- Use the public review form's product and normalized email lock before
    -- checking for a duplicate. The buyer lock above still protects retries
    -- across address changes.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('review:' || p_product_id::text),
      pg_catalog.hashtext(address)
    );
    -- The public form has no authenticated authorship record. An email
    -- match can prevent a second rating, never establish ownership.
    IF EXISTS (
      SELECT 1 FROM public.product_reviews prior
      WHERE prior.merchant_id = p_merchant_id AND prior.product_id = p_product_id
        AND prior.status = 'approved'
        AND private.storefront_rating_address(prior.customer_email) = address
    ) THEN
      RETURN jsonb_build_object('already_reviewed', true, 'product_id', p_product_id);
    END IF;
    INSERT INTO public.product_reviews
      (product_id, merchant_id, order_id, customer_email, customer_name, rating, status, verified_purchase)
    VALUES
      (p_product_id, p_merchant_id, NULL, '', 'Verified buyer', p_rating, 'pending', true)
    RETURNING id INTO review_key;
    INSERT INTO private.storefront_rating_authors(user_id, merchant_id, product_id, review_id, order_id, review_address)
    VALUES (buyer, p_merchant_id, p_product_id, review_key, purchase, address);
  END IF;
  SELECT jsonb_build_object('id', r.id, 'product_id', r.product_id, 'rating', r.rating,
    'created_at', r.created_at, 'status', r.status) INTO result
  FROM public.product_reviews r
  JOIN private.storefront_rating_authors a ON a.review_id = r.id AND a.user_id = buyer
    AND a.product_id = r.product_id AND a.merchant_id = r.merchant_id
  JOIN public.orders o ON o.id = a.order_id AND o.merchant_id = r.merchant_id
  WHERE r.id = review_key AND r.product_id = p_product_id AND r.merchant_id = p_merchant_id
    AND o.customer_id = p_customer_id AND r.rating = p_rating;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.rate_delivered_product(uuid, uuid, uuid, integer) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.rate_delivered_product(uuid, uuid, uuid, integer) TO authenticated;

-- Direct public submissions can miss pending rows under storefront RLS.
-- Check at insert time under the same transaction lock as signed-in ratings.
CREATE OR REPLACE FUNCTION private.guard_storefront_review_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  address text := private.storefront_rating_address(NEW.customer_email);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = NEW.merchant_id AND m.template_id = 'ogabassey'
  ) THEN
    RETURN NEW;
  END IF;
  -- A direct writer cannot create an approved row to veto a buyer's rating.
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
  END IF;
  IF address = '' THEN
    RETURN NEW;
  END IF;
  NEW.customer_email := address;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('review:' || NEW.product_id::text),
    pg_catalog.hashtext(address)
  );
  -- A public claim that arrives first may still await moderation. It must
  -- never be published in addition to the authenticated buyer's rating.
  IF EXISTS (
    SELECT 1 FROM private.storefront_rating_authors a
    WHERE a.merchant_id = NEW.merchant_id AND a.product_id = NEW.product_id
      AND a.review_address = address AND a.review_id <> NEW.id
  ) OR EXISTS (
    SELECT 1 FROM public.product_reviews prior
    WHERE prior.merchant_id = NEW.merchant_id AND prior.product_id = NEW.product_id
      AND prior.id <> NEW.id AND (TG_OP = 'INSERT' OR prior.status = 'approved')
      AND private.storefront_rating_address(prior.customer_email) = address
  ) THEN
    RAISE EXCEPTION 'Duplicate product review' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_storefront_review_insert()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER guard_storefront_review_approval
BEFORE UPDATE OF status ON public.product_reviews
FOR EACH ROW WHEN (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION private.guard_storefront_review_insert();
