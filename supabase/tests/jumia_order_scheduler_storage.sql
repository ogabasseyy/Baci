-- Synthetic fixtures, no provider or deployment. The success receipt and lease
-- are issued by the fixture owner, never by the role under test.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL request.method='POST';
SET LOCAL plpgsql.check_asserts=on;

CREATE FUNCTION pg_temp.order_storage_claim(op text, lease uuid, external_id text DEFAULT NULL,
  env text DEFAULT 'staging', life integer DEFAULT 15) RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage',
    'operation',op,'lease',lease,'environment',env,'order_id',external_id,'iat',t,'exp',t+life))::text
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) c
$$;

-- Stall after the cursor UPDATE and before the RPC returns. The RPC must
-- roll back that update, deny the receipt, and burn the lease.
CREATE TEMP SEQUENCE order_finish_delay_seen;
CREATE FUNCTION pg_temp.delay_order_finish() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state='finished' AND current_setting('test.order_finish_delay',true)='on' THEN
    PERFORM nextval('pg_temp.order_finish_delay_seen');
    PERFORM pg_sleep_until(NEW.expires_at+interval '2 milliseconds');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_finish_delay BEFORE UPDATE OF state ON jumia_order_private.lease
  FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_order_finish();

DO $test$
DECLARE
  m uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); g uuid:=gen_random_uuid();
  a uuid:=gen_random_uuid(); sibling_grant uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); l uuid; original jsonb; payload jsonb; ext text;
  checkpoint timestamptz:=date_trunc('second',clock_timestamp())-interval '1 second';
  mode text; permitted boolean; role_name text; ok boolean; cursor_ok boolean; repeat_ok boolean;
  cache_rpc text:='public.write_jumia_order_scheduler_cache(uuid,jsonb)';
  cursor_rpc text:='public.finish_jumia_order_scheduler_cursor(uuid,timestamptz)';
BEGIN
  ASSERT to_regprocedure(cache_rpc) IS NOT NULL AND to_regprocedure(cursor_rpc) IS NOT NULL,
    'global order IDs lack a guarded cache write and lease-bound cursor';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_preflight_worker',
    'jumia_preflight_proof_writer','jumia_preflight_credential_reader','jumia_credential_loader','jumia_quota_reserver','jumia_order_scheduler'] LOOP
    permitted:=role_name='jumia_order_scheduler';
    ASSERT has_function_privilege(role_name,cache_rpc,'EXECUTE')=permitted;
    ASSERT has_function_privilege(role_name,cursor_rpc,'EXECUTE')=permitted;
    ASSERT NOT has_schema_privilege(role_name,'jumia_order_private','USAGE');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.lease','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.member','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
  ASSERT (SELECT NOT (rolcanlogin OR rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
    FROM pg_roles WHERE rolname='jumia_order_scheduler');
  ASSERT (SELECT count(*)=1 AND bool_and(member='authenticator'::regrole AND NOT inherit_option AND set_option AND NOT admin_option)
    FROM pg_auth_members WHERE roleid='jumia_order_scheduler'::regrole);
  ASSERT NOT has_table_privilege('jumia_order_scheduler','public.jumia_orders','SELECT,INSERT,UPDATE,DELETE');
  ASSERT NOT has_table_privilege('jumia_order_scheduler','public.marketplace_integrations','SELECT,UPDATE');
  ASSERT NOT has_column_privilege('jumia_order_scheduler','public.jumia_authorizations','credential_ciphertext','SELECT');
  EXECUTE 'GRANT EXECUTE ON FUNCTION pg_temp.order_storage_claim(text,uuid,text,text,integer) TO jumia_order_scheduler';

  FOREACH other IN ARRAY ARRAY[other,m] LOOP
    u:=gen_random_uuid();
    INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
      VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
    PERFORM set_config('app.audit_actor_user_id',u::text,true);
    INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
      VALUES(other,u,u||'@example.test','Synthetic order storage',u::text,'pro','[]');
  END LOOP;
  SELECT id INTO other FROM public.merchants WHERE business_name='Synthetic order storage' AND id<>m;
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('c',64),repeat('s',64),now()+interval '1 hour',9007199254740993),
      (sibling_grant,m,repeat('d',64),repeat('s',64),now()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,sync_config)
    VALUES(g,m,'jumia','fixture-shop','fixture-market','NG',true,'self_authorization',a,'{"orders":true,"unrelated":123}');

  FOREACH mode IN ARRAY ARRAY['foreign','legacy-scope','wrong-canonical','stale-cursor','stale-version','wrong-environment',
    'wrong-operation','rollback-request','expired','missing-member','unattested-empty','cache-reassigned',
    'canonical-reassigned','notification-already-sent','replay','success','empty','initial-cursor','expires-during-finish',
    'unregistered-member','unknown-lease','other-grant','null-country','distinct-country'] LOOP
    DELETE FROM jumia_order_private.lease WHERE integration_id=g;
    DELETE FROM public.marketplace_integrations WHERE merchant_id=m AND marketplace_key='sibling-market';
    UPDATE public.marketplace_integrations SET last_sync_at=CASE WHEN mode<>'initial-cursor' THEN checkpoint-interval '1 hour' END,
      sync_error='synthetic' WHERE id=g;
    UPDATE public.jumia_authorizations SET rotation_version=9007199254740993 WHERE id=a;
    l:=gen_random_uuid(); b:=gen_random_uuid(); ext:='synthetic-'||l;
    INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,
      marketplace_key,country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,
      upper_cursor,opened_at,expires_at,page_complete)
      SELECT l,m,g,a,'staging',i.shop_id,i.marketplace_key,i.country_code,j.rotation_version,i.xmin,j.xmin,
        i.last_sync_at,i.sync_config,checkpoint,clock_timestamp(),clock_timestamp()+
          CASE WHEN mode='expires-during-finish' THEN interval '300 milliseconds' ELSE interval '2 minutes' END,
        mode<>'unattested-empty' FROM public.marketplace_integrations i,public.jumia_authorizations j WHERE i.id=g AND j.id=a;
    IF mode NOT IN ('empty','unattested-empty','initial-cursor','expires-during-finish') THEN
      INSERT INTO public.orders(id,merchant_id,order_number,total,external_source,external_id,import_metadata)
        VALUES(b,m,l::text,1,'jumia',ext,jsonb_build_object('platform','jumia','shopId','fixture-shop',
          'marketplaceKey',CASE WHEN mode='wrong-canonical' THEN 'other' ELSE 'fixture-market' END,'jumiaOrderId',ext));
      IF mode<>'unregistered-member' THEN
        INSERT INTO jumia_order_private.member(lease_id,order_id,baci_order_id) VALUES(l,ext,b);
      END IF;
    END IF;
    IF mode='unknown-lease' THEN DELETE FROM jumia_order_private.lease WHERE id=l; END IF;
    payload:=jsonb_build_object('merchant_id',m,'jumia_order_id',ext,'jumia_order_number','synthetic','jumia_shop_id','fixture-shop',
      'marketplace_key','fixture-market','status','shipped','customer_name','Fixture','customer_phone','','shipping_address','{}'::jsonb,
      'items','[{"id":"fixture"}]'::jsonb,'total_amount',1,'currency','NGN','created_at_jumia',checkpoint,'baci_order_id',b,'notification_sent',true);
    IF mode IN ('foreign','legacy-scope') THEN
      INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_shop_id,marketplace_key,status,items,currency,notification_sent)
        VALUES(CASE WHEN mode='foreign' THEN other ELSE m END,ext,'other-shop','other-market','original','[]','NGN',true);
      SELECT to_jsonb(j) INTO original FROM public.jumia_orders j WHERE j.jumia_order_id=ext;
    END IF;
    IF mode='stale-cursor' THEN UPDATE public.marketplace_integrations SET last_sync_at=checkpoint-interval '2 days' WHERE id=g; END IF;
    IF mode='stale-version' THEN UPDATE public.jumia_authorizations SET rotation_version=rotation_version+1 WHERE id=a; END IF;
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    PERFORM set_config('request.jwt.claims',pg_temp.order_storage_claim(
      CASE WHEN mode='wrong-operation' THEN 'finish' ELSE 'cache' END,l,ext,
      CASE WHEN mode='wrong-environment' THEN 'production' ELSE 'staging' END,
      CASE WHEN mode='expired' THEN 0 ELSE 15 END),true);
    IF mode='rollback-request' THEN PERFORM set_config('request.headers','{"Prefer":"tx=rollback"}',true); END IF;
    ok:=false; repeat_ok:=false;
    IF mode NOT IN ('empty','missing-member','unattested-empty','initial-cursor','expires-during-finish') THEN
      ok:=public.write_jumia_order_scheduler_cache(l,payload);
      IF mode IN ('success','replay') THEN
        repeat_ok:=public.write_jumia_order_scheduler_cache(l,payload);
        ASSERT repeat_ok,'same-tenant identical replay must be safe';
      END IF;
    END IF;
    IF mode IN ('cache-reassigned','canonical-reassigned','notification-already-sent','other-grant','null-country','distinct-country') THEN
      SET LOCAL ROLE NONE;
      SET LOCAL SESSION AUTHORIZATION DEFAULT;
      IF mode='cache-reassigned' THEN UPDATE public.jumia_orders SET merchant_id=other WHERE jumia_order_id=ext;
      ELSIF mode='canonical-reassigned' THEN UPDATE public.orders SET import_metadata='{}' WHERE id=b;
      ELSIF mode='notification-already-sent' THEN UPDATE public.jumia_orders SET notification_sent=true WHERE jumia_order_id=ext;
      ELSE
        INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
          connection_method,jumia_authorization_id,sync_config)
          VALUES(gen_random_uuid(),m,'jumia','fixture-shop','sibling-market',
            CASE mode WHEN 'other-grant' THEN 'NG' WHEN 'distinct-country' THEN 'KE' ELSE NULL END,
            true,'self_authorization',CASE WHEN mode='other-grant' THEN sibling_grant ELSE a END,'{"orders":true}');
      END IF;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_order_scheduler;
      IF mode='notification-already-sent' THEN
        ASSERT NOT public.write_jumia_order_scheduler_cache(l,payload||'{"notification_sent":false}'),
          'replay after a receipt change must preserve the notification and hold for a fresh lease';
      END IF;
    END IF;
    PERFORM set_config('request.headers','{}',true);
    PERFORM set_config('test.order_finish_delay',CASE WHEN mode='expires-during-finish' THEN 'on' ELSE 'off' END,true);
    PERFORM set_config('request.jwt.claims',pg_temp.order_storage_claim('finish',l),true);
    cursor_ok:=public.finish_jumia_order_scheduler_cursor(l,checkpoint);
    IF cursor_ok THEN ASSERT NOT public.finish_jumia_order_scheduler_cursor(l,checkpoint),'cursor replay'; END IF;
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    IF mode='expires-during-finish' THEN
      ASSERT (SELECT is_called FROM pg_temp.order_finish_delay_seen),'cursor UPDATE must have run before the expiry check';
      ASSERT (SELECT state='failed' FROM jumia_order_private.lease WHERE id=l),'post-write expiry must durably fail the lease';
    END IF;
    ASSERT ok=(mode IN ('success','replay','cache-reassigned','canonical-reassigned','notification-already-sent',
      'other-grant','null-country','distinct-country')),mode||' cache decision';
    ASSERT cursor_ok=(mode IN ('empty','success','replay','distinct-country')),mode||' cursor decision';
    ASSERT (SELECT (last_sync_at IS NOT DISTINCT FROM checkpoint)=cursor_ok AND sync_config->'unrelated'='123'::jsonb
      FROM public.marketplace_integrations WHERE id=g),mode||' cursor state';
    IF mode IN ('foreign','legacy-scope') THEN
      ASSERT (SELECT to_jsonb(j)=original FROM public.jumia_orders j WHERE j.jumia_order_id=ext),'collision changed existing row';
      ASSERT (SELECT state='failed' FROM jumia_order_private.lease WHERE id=l),'collision did not fence finish';
    ELSIF mode='cache-reassigned' THEN ASSERT (SELECT merchant_id=other FROM public.jumia_orders WHERE jumia_order_id=ext);
    ELSIF ok THEN
      ASSERT (SELECT merchant_id=m AND baci_order_id=b AND notification_sent=(mode='notification-already-sent')
        FROM public.jumia_orders WHERE jumia_order_id=ext);
    ELSE ASSERT NOT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id=ext); END IF;
  END LOOP;
END
$test$;
ROLLBACK;
\echo Jumia scheduler storage: scoped cache, foreign collisions, stale leases and one-shot cursor passed
