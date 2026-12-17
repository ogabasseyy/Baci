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

-- Exercise the signed-in path, including a legacy review with no trusted
-- authorship record. All fixtures and receipts roll back together.
BEGIN;
INSERT INTO auth.users(id,email,aud,role,email_confirmed_at) VALUES
  ('b4921000-0000-4000-8000-000000000001','rating-shop@example.test','authenticated','authenticated',now()),
  ('b4921000-0000-4000-8000-000000000002','rating-buyer@example.test','authenticated','authenticated',now());
SELECT set_config('request.jwt.claim.sub','b4921000-0000-4000-8000-000000000001',true);
INSERT INTO public.merchants(id,user_id,email,business_name,slug,template_id,is_published) VALUES
  ('b4921000-0000-4000-8000-000000000011','b4921000-0000-4000-8000-000000000001',
   'rating-shop@example.test','Rating test','buyer-rating-test','ogabassey',true);
INSERT INTO public.customers(id,user_id,merchant_id,email) VALUES
  ('b4921000-0000-4000-8000-000000000021','b4921000-0000-4000-8000-000000000002',
   'b4921000-0000-4000-8000-000000000011','rating-buyer@example.test');
INSERT INTO public.products(id,merchant_id,name,price,status) VALUES
  ('b4921000-0000-4000-8000-000000000031','b4921000-0000-4000-8000-000000000011','Phone',1000,'active'),
  ('b4921000-0000-4000-8000-000000000032','b4921000-0000-4000-8000-000000000011','Case',1000,'active');
INSERT INTO public.orders(id,merchant_id,customer_id,customer_email,order_number,total,amount_paid,payment_status,shipping_status) VALUES
  ('b4921000-0000-4000-8000-000000000041','b4921000-0000-4000-8000-000000000011',
   'b4921000-0000-4000-8000-000000000021','rating-buyer@example.test','RATING-PAID',2000,2000,' PAID ',E'\tDelivered ');
INSERT INTO public.order_items(order_id,product_id,name,price,quantity)
  SELECT 'b4921000-0000-4000-8000-000000000041', id, name, price, 1
  FROM public.products WHERE merchant_id='b4921000-0000-4000-8000-000000000011';
INSERT INTO public.product_reviews(merchant_id,product_id,customer_name,customer_email,rating,status)
  VALUES ('b4921000-0000-4000-8000-000000000011','b4921000-0000-4000-8000-000000000032',
          'Public reviewer',E'\tRATING-BUYER@example.test\r\n',3,'pending');

-- An approved, moderated legacy review blocks a second published rating.
UPDATE public.product_reviews SET status='approved'
WHERE product_id='b4921000-0000-4000-8000-000000000032';

-- A guest claim cannot veto verified proof. A pending verified submission
-- must suppress a second rating without becoming the buyer's private receipt.
SAVEPOINT verified_first;
UPDATE public.orders SET payment_status='paid', shipping_status='delivered'
WHERE id='b4921000-0000-4000-8000-000000000041';
SELECT set_config('request.jwt.claim.sub','',true);
SET LOCAL ROLE anon;
DO $$
BEGIN
  IF public.submit_storefront_product_review('b4921000-0000-4000-8000-000000000031',
      'rating-buyer@example.test',1)->>'code' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'Guest review failed';
  END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','b4921000-0000-4000-8000-000000000002',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  shop uuid := 'b4921000-0000-4000-8000-000000000011';
  buyer uuid := 'b4921000-0000-4000-8000-000000000021';
  phone uuid := 'b4921000-0000-4000-8000-000000000031';
  blocked jsonb := jsonb_build_object('product_id',phone,'already_reviewed',true);
  submitted jsonb;
BEGIN
  submitted := public.submit_storefront_product_review(phone,'rating-buyer@example.test',4);
  IF submitted->'review'->>'verified_purchase' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Unverified claim blocked verified submission';
  END IF;
  IF public.my_storefront_ratings(shop,buyer)->0 IS DISTINCT FROM blocked
    OR public.rate_delivered_product(shop,buyer,phone,5) IS DISTINCT FROM blocked THEN
    RAISE EXCEPTION 'Pending verified review could be rated a second time';
  END IF;
END $$;
RESET ROLE;
ROLLBACK TO verified_first;

SAVEPOINT untrusted;
INSERT INTO public.product_reviews(id,merchant_id,product_id,customer_email,rating,status)
VALUES ('b4921000-0000-4000-8000-000000000051','b4921000-0000-4000-8000-000000000011',
        'b4921000-0000-4000-8000-000000000031','rating-buyer@example.test',1,'pending');
SELECT set_config('request.jwt.claim.sub','b4921000-0000-4000-8000-000000000002',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  shop uuid := 'b4921000-0000-4000-8000-000000000011';
  buyer uuid := 'b4921000-0000-4000-8000-000000000021';
  phone uuid := 'b4921000-0000-4000-8000-000000000031';
BEGIN
  IF public.my_storefront_ratings(shop,buyer) @> jsonb_build_array(jsonb_build_object('product_id',phone))
    OR public.rate_delivered_product(shop,buyer,phone,5)->>'rating' IS DISTINCT FROM '5' THEN
    RAISE EXCEPTION 'An unmoderated email claim blocked a verified purchase';
  END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
  BEGIN
    UPDATE public.product_reviews SET status='approved'
      WHERE id='b4921000-0000-4000-8000-000000000051';
    RAISE EXCEPTION 'A competing email claim can be published alongside a signed-in rating';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;
END $$;
ROLLBACK TO untrusted;

SELECT set_config('request.jwt.claim.sub','b4921000-0000-4000-8000-000000000002',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  shop uuid := 'b4921000-0000-4000-8000-000000000011';
  buyer uuid := 'b4921000-0000-4000-8000-000000000021';
  phone uuid := 'b4921000-0000-4000-8000-000000000031';
  accessory uuid := 'b4921000-0000-4000-8000-000000000032';
  receipt jsonb;
  blocked jsonb := jsonb_build_object('product_id',accessory,'already_reviewed',true);
BEGIN
  IF public.my_storefront_ratings(shop,buyer) IS DISTINCT FROM jsonb_build_array(blocked) THEN
    RAISE EXCEPTION 'Untrusted legacy review visible in buyer history';
  END IF;
  receipt := public.rate_delivered_product(shop,buyer,phone,5);
  IF receipt->>'rating' IS DISTINCT FROM '5' OR receipt->>'status' IS DISTINCT FROM 'pending'
     OR receipt->>'id' IS NULL OR receipt ? 'customer_email' THEN
    RAISE EXCEPTION 'Eligible mixed-case purchase did not return a private pending receipt';
  END IF;
  -- Check the two-part transaction lock shared with public review submissions.
  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_locks
    WHERE pid = pg_catalog.pg_backend_pid() AND locktype = 'advisory'
      AND granted AND mode = 'ExclusiveLock' AND objsubid = 2
      AND classid = pg_catalog.hashtext('review:' || phone::text)::oid
      AND objid = pg_catalog.hashtext('rating-buyer@example.test')::oid
  ) THEN
    RAISE EXCEPTION 'Rating submission does not serialize with the public form';
  END IF;
  IF public.rate_delivered_product(shop,buyer,phone,5) IS DISTINCT FROM receipt
     OR public.rate_delivered_product(shop,buyer,phone,4) IS NOT NULL THEN
    RAISE EXCEPTION 'Rating retry did not preserve the original receipt';
  END IF;
  IF public.rate_delivered_product(shop,buyer,accessory,3) IS DISTINCT FROM blocked
     OR public.my_storefront_ratings(shop,buyer) IS DISTINCT FROM jsonb_build_array(receipt,blocked) THEN
    RAISE EXCEPTION 'Legacy review duplicated or claimed by email';
  END IF;
END $$;
RESET ROLE;
-- An unverified caller must not learn whether the buyer rated this item.
SAVEPOINT anonymous_after_rating;
SELECT set_config('request.jwt.claim.sub','',true);
SET LOCAL ROLE anon;
DO $$
BEGIN
  IF public.submit_storefront_product_review('b4921000-0000-4000-8000-000000000031',
      'rating-buyer@example.test',2)->>'code' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'Anonymous result disclosed private history';
  END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
  BEGIN
    UPDATE public.product_reviews SET status='approved'
      WHERE product_id='b4921000-0000-4000-8000-000000000031' AND NOT verified_purchase;
    RAISE EXCEPTION 'Unverified duplicate could be approved';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;
END $$;
ROLLBACK TO anonymous_after_rating;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.product_reviews(merchant_id,product_id,customer_email,rating,status,verified_purchase)
    VALUES ('b4921000-0000-4000-8000-000000000011','b4921000-0000-4000-8000-000000000031',
            E'\n RATING-BUYER@example.test \t',4,'pending',true);
    RAISE EXCEPTION 'Padded verified address duplicated a pending signed-in rating';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;
  BEGIN
    UPDATE public.orders SET payment_status='paid', shipping_status='delivered',
      customer_email='different@example.test' WHERE id='b4921000-0000-4000-8000-000000000041';
    PERFORM public.submit_storefront_product_review('b4921000-0000-4000-8000-000000000031',
        'different@example.test',4);
    RAISE EXCEPTION 'Public form duplicated a private rating on the same order';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN
    NULL;
  END;
  IF (SELECT count(*) FROM public.product_reviews
      WHERE merchant_id='b4921000-0000-4000-8000-000000000011') <> 2
    OR NOT EXISTS (SELECT FROM public.product_reviews
      r JOIN private.storefront_rating_authors a ON a.review_id=r.id
      WHERE a.order_id='b4921000-0000-4000-8000-000000000041'
        AND r.product_id='b4921000-0000-4000-8000-000000000031' AND r.verified_purchase) THEN
    RAISE EXCEPTION 'Incorrect rating count or verified purchase binding';
  END IF;
END $$;
UPDATE public.product_reviews SET status='approved'
WHERE product_id='b4921000-0000-4000-8000-000000000031';
SET LOCAL ROLE anon;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.product_reviews
    WHERE product_id='b4921000-0000-4000-8000-000000000031'
      AND status='approved' AND rating=5 AND order_id IS NULL AND customer_email=''
  ) THEN
    RAISE EXCEPTION 'Approved rating exposes private fields or is not visible';
  END IF;
END $$;
ROLLBACK;
