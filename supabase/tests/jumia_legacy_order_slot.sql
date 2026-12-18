BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  fn text:='public.reserve_jumia_legacy_order_slot(uuid,uuid,text,text)';
BEGIN
  ASSERT NOT has_function_privilege('authenticated',fn,'EXECUTE');
  ASSERT NOT has_function_privilege('anon',fn,'EXECUTE');
  ASSERT has_function_privilege('service_role',fn,'EXECUTE');
  ASSERT NOT has_table_privilege('service_role','public.jumia_legacy_edge_owners','INSERT,UPDATE,DELETE');
  ASSERT NOT has_table_privilege('authenticated','public.jumia_legacy_edge_owners','SELECT,INSERT,UPDATE,DELETE');
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Synthetic legacy worker',u::text,'pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,connection_method,sync_config)
    VALUES(i,m,'jumia','shop','market','NG',true,'oauth','{"orders":"true"}');
  ASSERT NOT public.reserve_jumia_legacy_order_slot(i,m,'shop','vps');
  UPDATE public.marketplace_integrations SET sync_config='{"orders":true}' WHERE id=i;
  ASSERT NOT public.reserve_jumia_legacy_order_slot(i,m,'shop','edge');
  ASSERT public.reserve_jumia_legacy_order_slot(i,m,'shop','vps');
  INSERT INTO public.jumia_legacy_edge_owners VALUES(i,m,'shop');
  SET LOCAL ROLE service_role;
  ASSERT NOT public.reserve_jumia_legacy_order_slot(i,m,'shop','vps');
  ASSERT NOT public.reserve_jumia_legacy_order_slot(i,m,'different','edge');
  ASSERT NOT public.reserve_jumia_legacy_order_slot(i,gen_random_uuid(),'shop','edge');
  ASSERT public.reserve_jumia_legacy_order_slot(i,m,'shop','edge');
  RESET ROLE;
  ASSERT (SELECT count(*)=2 FROM jumia_quota_private.slots);
END $test$;
ROLLBACK;
