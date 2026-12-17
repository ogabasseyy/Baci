-- Transactional RLS regression. Run on a disposable database after migrations.
BEGIN;
INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES
 ('af1e0000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','saved-plan-owner@example.test','test',now(),now(),now(),'{}','{}'),
 ('af1e0000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','saved-plan-stranger@example.test','test',now(),now(),now(),'{}','{}'),
 ('af1e0000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','saved-plan-merchant@example.test','test',now(),now(),now(),'{}','{}');
SELECT set_config('request.jwt.claim.sub','af1e0000-0000-4000-8000-000000000003',true);
INSERT INTO public.merchants(id,user_id,email,business_name,slug)
VALUES ('af1e0000-0000-4000-8000-000000000011','af1e0000-0000-4000-8000-000000000003','saved-plan-merchant@example.test','Booking block fixture','oxygen-saved-plan-rls-fixture');
INSERT INTO public.customers(id,merchant_id,user_id,first_name,last_name,email)
VALUES ('af1e0000-0000-4000-8000-000000000021','af1e0000-0000-4000-8000-000000000011','af1e0000-0000-4000-8000-000000000001','Test','Customer','saved-plan-owner@example.test');
INSERT INTO public.orders(id,merchant_id,customer_id,order_number,total,currency,payment_status,payment_method,shipping_status,cancelled_at)
VALUES ('af1e0000-0000-4000-8000-000000000031','af1e0000-0000-4000-8000-000000000011','af1e0000-0000-4000-8000-000000000021','OXYGEN-ELIGIBILITY-RLS',400000,'NGN','unpaid','oxygen','cancelled',now());
INSERT INTO public.oxygen_workflows(id,order_id,merchant_id,customer_id)
VALUES ('af1e0000-0000-4000-8000-000000000041','af1e0000-0000-4000-8000-000000000031','af1e0000-0000-4000-8000-000000000011','af1e0000-0000-4000-8000-000000000021');
SELECT set_config('request.jwt.claim.sub','af1e0000-0000-4000-8000-000000000001',true);
DO $$
DECLARE
  w uuid := 'af1e0000-0000-4000-8000-000000000041';
  c uuid := 'af1e0000-0000-4000-8000-000000000021';
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub','af1e0000-0000-4000-8000-000000000002',true);
    DELETE FROM public.customers WHERE id=c;
    RAISE EXCEPTION 'Foreign checkout was discarded';
  EXCEPTION
    WHEN foreign_key_violation THEN NULL;
    WHEN insufficient_privilege THEN
      -- The financial guard can block order detachment before the workflow FK.
      IF SQLERRM <> 'order_edit_forbidden' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO oxygen_private.provider_states(workflow_id,state)
      VALUES(w,'{"applicationReference":"af1e0000-0000-4000-8000-000000000071"}');
    PERFORM public.delete_current_storefront_account();
    RAISE EXCEPTION 'Provider state was discarded';
  EXCEPTION
    WHEN foreign_key_violation THEN NULL;
    WHEN insufficient_privilege THEN
      -- The financial guard can block order detachment before the workflow FK.
      IF SQLERRM <> 'order_edit_forbidden' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.oxygen_workflows SET stage='booked',version=1 WHERE id=w;
    PERFORM public.delete_current_storefront_account();
    RAISE EXCEPTION 'Booking was discarded';
  EXCEPTION
    WHEN foreign_key_violation THEN NULL;
    WHEN insufficient_privilege THEN
      -- The financial guard can block order detachment before the workflow FK.
      IF SQLERRM <> 'order_edit_forbidden' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT FROM auth.users WHERE id=auth.uid())
    OR NOT EXISTS (SELECT FROM public.oxygen_workflows WHERE id=w AND customer_id=c)
    OR NOT EXISTS (SELECT FROM public.orders WHERE id='af1e0000-0000-4000-8000-000000000031'
      AND customer_id=c AND total=400000 AND payment_status='unpaid')
  THEN RAISE EXCEPTION 'Protected checkout changed'; END IF;
  PERFORM public.delete_current_storefront_account();
  IF EXISTS (SELECT FROM auth.users WHERE id=auth.uid())
    OR EXISTS (SELECT FROM public.customers WHERE id=c)
    OR EXISTS (SELECT FROM public.oxygen_workflows WHERE id=w)
    OR NOT EXISTS (SELECT FROM public.orders WHERE id='af1e0000-0000-4000-8000-000000000031'
      AND total=400000 AND customer_id IS NULL AND payment_status='unpaid' AND cancelled_at IS NOT NULL)
  THEN RAISE EXCEPTION 'Cancelled checkout cleanup failed'; END IF;
END $$;
ROLLBACK;
