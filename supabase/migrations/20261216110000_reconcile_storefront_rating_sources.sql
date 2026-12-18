-- Reconcile the verified public form with private, signed-in quick ratings.
-- A verified order or a moderated legacy review can suppress a second rating.
-- The public row is never returned as a private receipt.
CREATE OR REPLACE FUNCTION private.has_storefront_review(
  shop uuid, item uuid, customer uuid, address text
) RETURNS boolean LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.product_reviews r
    LEFT JOIN public.orders o ON o.id = r.order_id AND o.merchant_id = r.merchant_id
    WHERE r.merchant_id = shop AND r.product_id = item
      AND (
        (r.status = 'approved' AND private.storefront_rating_address(r.customer_email) = address)
        OR (r.verified_purchase IS TRUE AND o.id IS NOT NULL AND (
          o.customer_id = customer OR private.storefront_rating_address(r.customer_email) = address
        ))
      )
  )
$$;
REVOKE ALL ON FUNCTION private.has_storefront_review(uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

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
    SELECT DISTINCT oi.product_id
    FROM public.customers c
    JOIN public.merchants m ON m.id = c.merchant_id AND m.template_id = 'ogabassey'
    JOIN public.orders o ON o.customer_id = c.id AND o.merchant_id = c.merchant_id
    JOIN public.order_items oi ON oi.order_id = o.id
    JOIN public.products p ON p.id = oi.product_id AND p.merchant_id = o.merchant_id
    WHERE c.user_id = (SELECT auth.uid()) AND c.id = p_customer_id AND c.merchant_id = p_merchant_id
      AND nullif(private.storefront_rating_address(c.email), '') IS NOT NULL
      AND lower(regexp_replace(o.payment_status::text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = 'paid'
      AND lower(regexp_replace(o.shipping_status::text, '^[[:space:]]+|[[:space:]]+$', '', 'g')) = 'delivered'
      AND private.has_storefront_review(c.merchant_id, oi.product_id, c.id, private.storefront_rating_address(c.email))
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
    -- Both verified entry points take the same customer lock even when
    -- different orders or different checkout addresses are used.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('review:customer:' || p_product_id::text),
      pg_catalog.hashtext(p_customer_id::text)
    );
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('review:' || p_product_id::text),
      pg_catalog.hashtext(address)
    );
    IF private.has_storefront_review(p_merchant_id, p_product_id, p_customer_id, address) THEN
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

-- The public RPC checks unverified submissions independently. Never disclose
-- a buyer's private rating to someone submitting just an email address.
CREATE OR REPLACE FUNCTION private.guard_storefront_review_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  address text := private.storefront_rating_address(NEW.customer_email);
  customer uuid;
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
  IF TG_OP = 'INSERT' AND NEW.verified_purchase IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF NEW.verified_purchase IS TRUE AND NEW.order_id IS NOT NULL THEN
    SELECT o.customer_id INTO customer FROM public.orders o
    WHERE o.id = NEW.order_id AND o.merchant_id = NEW.merchant_id;
    IF customer IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtext('review:customer:' || NEW.product_id::text),
        pg_catalog.hashtext(customer::text)
      );
    END IF;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('review:' || NEW.product_id::text),
    pg_catalog.hashtext(address)
  );
  -- A public claim that arrives first may still await moderation. It must
  -- never be published in addition to the authenticated buyer's rating.
  IF EXISTS (
    SELECT 1 FROM private.storefront_rating_authors a
    LEFT JOIN public.orders o ON o.id = a.order_id AND o.merchant_id = a.merchant_id
    WHERE a.merchant_id = NEW.merchant_id AND a.product_id = NEW.product_id
      AND a.review_id <> NEW.id AND (
        a.review_address = address OR o.customer_id = customer
        OR (NEW.verified_purchase IS TRUE AND a.order_id = NEW.order_id)
      )
  ) OR EXISTS (
    SELECT 1 FROM public.product_reviews prior
    WHERE prior.merchant_id = NEW.merchant_id AND prior.product_id = NEW.product_id
      AND prior.id <> NEW.id AND (prior.verified_purchase IS TRUE OR prior.status = 'approved')
      AND private.storefront_rating_address(prior.customer_email) = address
  ) THEN
    RAISE EXCEPTION 'Duplicate product review' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_storefront_review_insert()
  FROM PUBLIC, anon, authenticated, service_role;
