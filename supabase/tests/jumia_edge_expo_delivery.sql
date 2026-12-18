BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  a uuid:=gen_random_uuid(); k text:=gen_random_uuid()::text;
  tbl text:='public.jumia_edge_expo_delivery';
BEGIN
  ASSERT NOT has_table_privilege('authenticated',tbl,'SELECT,INSERT,UPDATE,DELETE');
  ASSERT NOT has_table_privilege('anon',tbl,'SELECT,INSERT,UPDATE,DELETE');
  ASSERT NOT has_table_privilege('service_role',tbl,'DELETE');
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Synthetic Edge delivery',u::text,'pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,connection_method,sync_config)
    VALUES(i,m,'jumia','shop','oauth','NG',true,'oauth','{"orders":true}');
  INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_shop_id,status)
    VALUES(m,k,'shop','PENDING');
  SET LOCAL ROLE service_role;
  INSERT INTO public.jumia_edge_expo_delivery(merchant_id,integration_id,shop_id,jumia_order_id)
    VALUES(m,i,'shop',k);
  BEGIN
    UPDATE public.jumia_edge_expo_delivery SET state='sending',attempt_id=a WHERE merchant_id=m;
    ASSERT false,'claim without ownership';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='order notification scope unavailable';
  END;
  RESET ROLE;
  INSERT INTO public.jumia_legacy_edge_owners VALUES(i,m,'shop');
  SET LOCAL ROLE service_role;
  UPDATE public.jumia_edge_expo_delivery SET state='sending',attempt_id=a WHERE merchant_id=m AND state='ready';
  ASSERT FOUND;
  INSERT INTO public.jumia_edge_expo_delivery(merchant_id,integration_id,shop_id,jumia_order_id)
    VALUES(m,i,'shop',k) ON CONFLICT (merchant_id,jumia_order_id) DO NOTHING;
  ASSERT NOT FOUND;
  UPDATE public.jumia_edge_expo_delivery SET state='sending',attempt_id=gen_random_uuid() WHERE merchant_id=m AND state='ready';
  ASSERT NOT FOUND;
  UPDATE public.jumia_edge_expo_delivery SET state='accepted',tickets=ARRAY['ticket'] WHERE merchant_id=m AND attempt_id=a;
  ASSERT FOUND;
  UPDATE public.jumia_edge_expo_delivery SET state='done',tickets=NULL WHERE merchant_id=m AND attempt_id=a;
  ASSERT FOUND;
  BEGIN
    UPDATE public.jumia_edge_expo_delivery SET state='ready',attempt_id=NULL WHERE merchant_id=m;
    ASSERT false,'cannot reopen settled attempt';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='invalid notification transition';
  END;
  RESET ROLE;
END $test$;
ROLLBACK;
