BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); k text:=gen_random_uuid()::text;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Synthetic cache owner',u::text,'pro','[]');
  SET LOCAL ROLE service_role;
  INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_shop_id,status,notification_sent,manual_origin)
    VALUES(m,k,'original','PENDING',true,true);
  BEGIN
    INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_shop_id,status)
      VALUES(m,k,'other','SHIPPED') ON CONFLICT (jumia_order_id)
      DO UPDATE SET jumia_shop_id=EXCLUDED.jumia_shop_id,status=EXCLUDED.status;
    ASSERT false,'changed shop on conflict';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='Jumia cache identity mismatch';
  END;
  BEGIN
    UPDATE public.jumia_orders SET merchant_id=gen_random_uuid() WHERE jumia_order_id=k;
    ASSERT false,'changed merchant';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='Jumia cache identity mismatch';
  END;
  BEGIN
    UPDATE public.jumia_orders SET manual_origin=false WHERE jumia_order_id=k;
    ASSERT false,'changed origin on update';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='Jumia cache identity mismatch';
  END;
  BEGIN
    UPDATE public.jumia_orders SET notification_sent=false WHERE jumia_order_id=k;
    ASSERT false,'reopened a delivered order';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='Jumia cache identity mismatch';
  END;
  UPDATE public.jumia_orders SET status='SHIPPED' WHERE jumia_order_id=k;
  ASSERT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id=k AND merchant_id=m
    AND jumia_shop_id='original' AND status='SHIPPED' AND notification_sent AND manual_origin);
  RESET ROLE;
END $test$;
ROLLBACK;
