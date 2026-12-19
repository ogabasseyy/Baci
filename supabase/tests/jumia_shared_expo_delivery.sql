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
  -- Simulate a row inherited from the pre-fence ledger.
  INSERT INTO public.jumia_edge_expo_delivery(merchant_id,integration_id,shop_id,jumia_order_id,legacy_hold)
    VALUES(m,i,'shop',k,true);
  SET LOCAL ROLE service_role;
  BEGIN
    UPDATE public.jumia_edge_expo_delivery SET state='sending',sender='vps',attempt_id=a,legacy_hold=false WHERE merchant_id=m;
    ASSERT false,'unreconciled historic obligation';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='order notification history requires reconciliation';
  END;
  RESET ROLE;
  DELETE FROM public.jumia_edge_expo_delivery WHERE merchant_id=m;
  INSERT INTO public.push_notification_attempts(merchant_id,notification_type,title,body,status,payload)
    VALUES(m,'new_order','synthetic','synthetic','failed',jsonb_build_object('jumia_order_id',k));
  SET LOCAL ROLE service_role;
  BEGIN
    INSERT INTO public.jumia_edge_expo_delivery(merchant_id,integration_id,shop_id,jumia_order_id)
      VALUES(m,i,'shop',k);
    ASSERT false,'unreconciled aggregate attempt';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='order notification history requires reconciliation';
  END;
  RESET ROLE;
  DELETE FROM public.push_notification_attempts WHERE merchant_id=m;
  SET LOCAL ROLE service_role;
  INSERT INTO public.jumia_edge_expo_delivery(merchant_id,integration_id,shop_id,jumia_order_id)
    VALUES(m,i,'shop',k);
  UPDATE public.jumia_edge_expo_delivery SET state='sending',sender='vps',attempt_id=a
    WHERE merchant_id=m AND state='ready';
  ASSERT FOUND;
  UPDATE public.jumia_edge_expo_delivery SET state='sending',attempt_id=gen_random_uuid()
    WHERE merchant_id=m AND state='ready';
  ASSERT NOT FOUND;
  UPDATE public.jumia_edge_expo_delivery SET state='ready',sender='edge',attempt_id=NULL
    WHERE merchant_id=m AND state='sending' AND attempt_id=a;
  ASSERT FOUND;
  RESET ROLE;
  INSERT INTO public.jumia_legacy_edge_owners VALUES(i,m,'shop');
  SET LOCAL ROLE service_role;
  BEGIN
    UPDATE public.jumia_edge_expo_delivery SET state='sending',sender='vps',attempt_id=a WHERE merchant_id=m;
    ASSERT false,'VPS cannot claim Edge orders';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='order notification scope unavailable';
  END;
  RESET ROLE;
  DELETE FROM public.jumia_legacy_edge_owners WHERE integration_id=i;
  SET LOCAL ROLE service_role;
  UPDATE public.jumia_edge_expo_delivery SET state='sending',sender='vps',attempt_id=a WHERE merchant_id=m;
  ASSERT FOUND;
  UPDATE public.jumia_edge_expo_delivery SET state='done',vps_delivered=true
    WHERE merchant_id=m AND attempt_id=a AND state='sending';
  ASSERT FOUND;
  BEGIN
    UPDATE public.jumia_edge_expo_delivery SET state='ready',attempt_id=NULL,sender='edge',vps_delivered=false WHERE merchant_id=m;
    ASSERT false,'no replay of a confirmed attempt';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='invalid notification transition';
  END;
  RESET ROLE;
  DELETE FROM public.jumia_edge_expo_delivery WHERE merchant_id=m;
  INSERT INTO public.jumia_edge_expo_delivery(merchant_id,integration_id,shop_id,jumia_order_id,legacy_hold)
    VALUES(m,i,'shop',k,true);
  SET LOCAL ROLE service_role;
  BEGIN
    UPDATE public.jumia_edge_expo_delivery SET state='done' WHERE merchant_id=m;
    ASSERT false,'no terminal transition without a sent marker';
  EXCEPTION WHEN raise_exception THEN
    ASSERT SQLERRM='order notification history requires reconciliation';
  END;
  UPDATE public.jumia_orders SET notification_sent=true WHERE merchant_id=m AND jumia_order_id=k;
  UPDATE public.jumia_edge_expo_delivery SET state='done' WHERE merchant_id=m AND state='ready';
  ASSERT FOUND AND EXISTS(SELECT FROM public.jumia_edge_expo_delivery WHERE merchant_id=m
    AND legacy_hold AND state='done' AND attempt_id IS NULL AND sender='edge');
  RESET ROLE;
END $test$;
ROLLBACK;
