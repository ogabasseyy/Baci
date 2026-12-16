-- Direct public submissions can miss pending rows under storefront RLS.
-- Check at insert time under the same transaction lock as signed-in ratings.
CREATE OR REPLACE FUNCTION private.guard_storefront_review_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  address text := pg_catalog.lower(pg_catalog.btrim(NEW.customer_email));
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.merchants m
    WHERE m.id = NEW.merchant_id AND m.template_id = 'ogabassey'
  ) THEN
    RETURN NEW;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('review:' || NEW.product_id::text),
    pg_catalog.hashtext(address)
  );
  IF EXISTS (
    SELECT 1 FROM public.product_reviews prior
    WHERE prior.merchant_id = NEW.merchant_id AND prior.product_id = NEW.product_id
      AND pg_catalog.lower(pg_catalog.btrim(prior.customer_email)) = address
  ) THEN
    RAISE EXCEPTION 'Duplicate product review' USING ERRCODE = 'PT409';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_storefront_review_insert()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER guard_storefront_review_insert
BEFORE INSERT ON public.product_reviews
FOR EACH ROW EXECUTE FUNCTION private.guard_storefront_review_insert();
