-- The authorship map is private even for signed-in users. Approved reviews
-- and the public submission path cannot grant access to a member's history.
BEGIN;
DO $$
DECLARE
  proc regprocedure;
BEGIN
  FOREACH proc IN ARRAY ARRAY[
    'public.my_storefront_ratings(uuid,uuid)'::regprocedure,
    'public.rate_delivered_product(uuid,uuid,uuid,integer)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon', proc, 'EXECUTE')
       OR has_function_privilege('service_role', proc, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', proc, 'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected rating privileges for %', proc;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'private.storefront_rating_authors', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('anon', 'private.storefront_rating_authors', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Private rating map exposed';
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE merchant uuid := gen_random_uuid(); customer uuid := gen_random_uuid();
BEGIN
  IF public.my_storefront_ratings(merchant, customer) IS DISTINCT FROM '[]'::jsonb
    OR public.rate_delivered_product(merchant, customer, gen_random_uuid(), 4) IS NOT NULL THEN
    RAISE EXCEPTION 'An unrelated buyer could read or write ratings';
  END IF;
END $$;
ROLLBACK;

BEGIN;
DO $$
DECLARE proc regprocedure := 'private.queue_storefront_rating_notifications()'::regprocedure;
BEGIN
  IF has_function_privilege('anon', proc, 'EXECUTE')
    OR has_function_privilege('authenticated', proc, 'EXECUTE')
    OR has_function_privilege('service_role', proc, 'EXECUTE') THEN
    RAISE EXCEPTION 'Client can invoke the notification worker';
  END IF;
  IF pg_catalog.to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='queue-storefront-rating-notifications'
      AND command='SELECT private.queue_storefront_rating_notifications()' AND active) THEN
      RAISE EXCEPTION 'Rating notifications are not scheduled';
    END IF;
  END IF;
END $$;
ROLLBACK;

-- Legacy submissions have no trusted authorship map. They block another
-- rating but never authorize a private receipt or a history entry.
BEGIN;
DO $$
DECLARE
  body text := pg_get_functiondef('public.rate_delivered_product(uuid,uuid,uuid,integer)'::regprocedure);
  history text := pg_get_functiondef('public.my_storefront_ratings(uuid,uuid)'::regprocedure);
BEGIN
  IF position('lower(btrim(prior.customer_email)) = address' in body) = 0
     OR position('prior.merchant_id = p_merchant_id' in body) = 0
     OR position('prior.product_id = p_product_id' in body) = 0
     OR position('customer_email' in history) > 0 THEN
    RAISE EXCEPTION 'Legacy duplicate or private history guard missing';
  END IF;
  IF position('lower(regexp_replace(o.payment_status' in body) = 0
     OR position('lower(regexp_replace(o.shipping_status' in body) = 0 THEN
    RAISE EXCEPTION 'Order status comparison must match the buyer order projection';
  END IF;
END $$;
ROLLBACK;
