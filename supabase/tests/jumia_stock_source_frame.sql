-- Synthetic owner-only inputs. No credentials, vendor dispatch, or activation.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
-- Simulate a preview insertion that was reached while authorized but finished
-- after expiry. The sequence keeps this receipt even if the insert rolls back.
CREATE TEMP SEQUENCE stock_source_delay_seen;
CREATE FUNCTION pg_temp.delay_stock_source_preview()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE deadline timestamptz;
BEGIN
  IF current_setting('test.stock_source_late_preview',true)='on' THEN
    SELECT expires_at INTO STRICT deadline FROM jumia_stock_private.source_approval WHERE batch_id=NEW.batch_id;
    ASSERT clock_timestamp()<deadline,'preview insert must begin while the approval is live';
    PERFORM pg_sleep_until(deadline);
    PERFORM nextval('pg_temp.stock_source_delay_seen');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER delay_test_stock_source_preview AFTER INSERT ON jumia_stock_private.source_frame
  FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_stock_source_preview();

DO $$
DECLARE
  actor uuid; merchant uuid:=gen_random_uuid(); foreign_merchant uuid:=gen_random_uuid(); tenant uuid;
  integration uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid(); grant_id uuid;
  p uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); other_p uuid:=gen_random_uuid(); foreign_p uuid:=gen_random_uuid();
  plain_map uuid:=gen_random_uuid(); variant_map uuid:=gen_random_uuid(); raw_parent uuid:=gen_random_uuid();
  plain_sid uuid:=gen_random_uuid(); variant_sid uuid:=gen_random_uuid(); b uuid; l uuid; proof uuid;
  t timestamptz:=clock_timestamp(); cases text; approval_targets jsonb; ready jsonb; digest bytea; role_name text;
  source_namespace text; connection text; env text; approved_env text; marked integer;
  approved_reference text; verified_sku text; prepared boolean;
  n bigint:=floor(extract(epoch FROM t)); slots_before integer;
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.prepare_source_frame(uuid)') IS NOT NULL,
    'a stock source frame must be explicitly approved before producing any preview';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver','jumia_credential_loader'] LOOP
    ASSERT NOT has_function_privilege(role_name,'jumia_stock_private.prepare_source_frame(uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(role_name,'jumia_stock_private.recheck_source_frame(uuid)','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.source_approval','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.source_frame','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
  FOREACH tenant IN ARRAY ARRAY[merchant,foreign_merchant] LOOP
    actor:=gen_random_uuid();
    INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
      VALUES(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor||'@example.test',t,t,'{}','{}');
    PERFORM set_config('app.audit_actor_user_id',actor::text,true);
    INSERT INTO public.merchants(id,user_id,email,business_name,slug)
      VALUES(tenant,actor,actor||'@example.test','Synthetic stock source',actor::text);
  END LOOP;
  INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity)
    VALUES(p,merchant,'Stock fallback',100,11,0),(other_p,merchant,'Other product',100,80,3),
      (foreign_p,foreign_merchant,'Foreign product',100,50,4);
  INSERT INTO public.product_variants(id,product_id,merchant_id,stock_quantity) VALUES(v,other_p,merchant,4);

  FOREACH cases IN ARRAY ARRAY['no-witness','rebound','foreign-product','other-variant','disabled','legacy-id-conflict',
    'duplicate','rotated-grant','unselected-duplicate','cross-namespace','cross-namespace-self','wrong-source-namespace',
    'other-shop','disabled-other-namespace',
    'incomplete','wrong-digest','expired','late-insert','oauth','self_authorization'] LOOP
    BEGIN
      b:=gen_random_uuid(); l:=gen_random_uuid(); proof:=gen_random_uuid();
      env:='staging'; approved_env:=CASE WHEN cases='rebound' THEN 'production' ELSE env END;
      connection:=CASE WHEN cases IN ('self_authorization','rotated-grant','cross-namespace-self')
        THEN 'self_authorization' ELSE 'oauth' END;
      source_namespace:=CASE WHEN connection='oauth' THEN 'oauth' ELSE 'jumia-ng' END;
      grant_id:=NULL;
      IF connection='self_authorization' THEN
        grant_id:=gen_random_uuid();
        INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
          VALUES(grant_id,merchant,repeat('c',64),repeat('s',64),t+interval '1 hour',
            CASE WHEN cases='rotated-grant' THEN 2 ELSE 1 END);
      END IF;
      INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
        connection_method,jumia_authorization_id,sync_config)
        VALUES(integration,merchant,'jumia',shop::text,source_namespace,'NG',true,connection,grant_id,'{"stock":true}');
      INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,variant_id,jumia_sku,jumia_shop_id,marketplace_key,
        jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
        VALUES(plain_map,merchant,CASE WHEN cases='foreign-product' THEN foreign_p ELSE p END,NULL,
          'P',''||shop,CASE WHEN cases='wrong-source-namespace' THEN 'jumia-ke' ELSE source_namespace END,
          'plain-sku',raw_parent::text,'synced',NULL,CASE WHEN cases='disabled' THEN false END),
          (variant_map,merchant,CASE WHEN cases='other-variant' THEN p ELSE other_p END,v,'V',''||shop,source_namespace,
            ' Écran-新 ',raw_parent::text,'synced',true,true);
      IF cases IN ('unselected-duplicate','cross-namespace','cross-namespace-self','other-shop','disabled-other-namespace') THEN
        INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,variant_id,jumia_sku,jumia_shop_id,marketplace_key,
          jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
          VALUES(gen_random_uuid(),merchant,other_p,NULL,'competing-local-row',
            CASE WHEN cases='other-shop' THEN gen_random_uuid() ELSE shop END::text,
            CASE WHEN cases='unselected-duplicate' THEN source_namespace
              WHEN cases='cross-namespace-self' THEN 'oauth' ELSE 'jumia-ke' END,
            'plain-sku',gen_random_uuid()::text,'synced',true,cases<>'disabled-other-namespace');
      END IF;
      approved_reference:=CASE WHEN cases='legacy-id-conflict' THEN gen_random_uuid() ELSE raw_parent END::text;
      verified_sku:=CASE WHEN cases='duplicate' THEN 'plain-sku' ELSE ' Écran-新 ' END;
      approval_targets:=jsonb_build_array(
        jsonb_build_object('mappingId',plain_map,'localProductId',CASE WHEN cases='foreign-product' THEN foreign_p ELSE p END,
          'localVariantId',NULL,'sellerSku','plain-sku','referenceId',approved_reference,'outboundSid',plain_sid),
        jsonb_build_object('mappingId',variant_map,'localProductId',CASE WHEN cases='other-variant' THEN p ELSE other_p END,
          'localVariantId',v,'sellerSku',verified_sku,'referenceId',raw_parent,'outboundSid',variant_sid));
      ready:=(SELECT jsonb_agg(jsonb_build_object('mappingId',x.id,'sellerSku',x.sku,'id',x.sid,'stock',x.units) ORDER BY x.id)
        FROM (VALUES (plain_map,'plain-sku',plain_sid,11),(variant_map,' Écran-新 ',variant_sid,4)) AS x(id,sku,sid,units));
      digest:=sha256(convert_to(ready::text,'UTF8'));
      INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
        shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
        VALUES(b,l,proof,t+interval '23 seconds',t+interval '22 seconds',env,merchant,integration,shop,'jumia-ng',connection,1,
          CASE WHEN cases='wrong-digest' THEN sha256('wrong'::bytea) ELSE digest END);
      IF cases<>'no-witness' THEN
        INSERT INTO jumia_stock_private.source_approval(batch_id,lease_id,proof_id,environment,merchant_id,integration_id,
          shop_id,marketplace_key,connection_type,credential_revision,authorization_id,country_code,observed_at,expires_at,
          receipt_sha256,targets)
        VALUES(b,l,proof,approved_env,merchant,integration,shop,'jumia-ng',connection,1,grant_id,'NG',
          CASE WHEN cases='expired' THEN t-interval '10 seconds' ELSE t END,
          CASE WHEN cases='expired' THEN t-interval '1 second'
            WHEN cases='late-insert' THEN clock_timestamp()+interval '250 milliseconds' ELSE t+interval '20 seconds' END,
          sha256('fixture witness only'::bytea),CASE WHEN cases='incomplete' THEN approval_targets-1 ELSE approval_targets END);
      END IF;
      IF cases='late-insert' THEN
        PERFORM set_config('test.stock_source_late_preview','on',true);
        prepared:=jumia_stock_private.prepare_source_frame(b);
        ASSERT (SELECT is_called FROM pg_temp.stock_source_delay_seen),'fixture did not reach the preview insert';
        ASSERT prepared IS FALSE,'preview completed after its approval expired';
        ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.source_frame WHERE batch_id=b),
          'late preview must roll back its inserted frame';
      ELSIF cases IN ('oauth','self_authorization','other-shop','disabled-other-namespace') THEN
        ASSERT jumia_stock_private.prepare_source_frame(b) IS TRUE,cases;
        ASSERT jumia_stock_private.recheck_source_frame(b) IS TRUE,cases;
        ASSERT (SELECT wire_products FROM jumia_stock_private.source_frame WHERE batch_id=b)=ready,
          'product quantity falls back to 11; variant quantity is 4; payload uses outbound SID';
        ASSERT jumia_stock_private.prepare_source_frame(b) IS FALSE,'one immutable preview per batch';
        SELECT count(*) INTO slots_before FROM jumia_quota_private.slots;
        ASSERT jumia_stock_private.claim_bound_attempt(b,l,proof,gen_random_uuid(),n,n+15) IS NULL,
          'an owner-seeded preview is not a send permit';
        ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=slots_before;
        ASSERT (SELECT state FROM jumia_stock_private.batch WHERE id=b)='new';
        BEGIN
          UPDATE jumia_stock_private.source_approval SET receipt_sha256=sha256('other valid digest'::bytea) WHERE batch_id=b;
          GET DIAGNOSTICS marked=ROW_COUNT;
          ASSERT marked=0,'approved witness is immutable';
        EXCEPTION WHEN check_violation THEN NULL;
        END;
        UPDATE public.products SET stock_quantity=5 WHERE id=p;
        ASSERT jumia_stock_private.recheck_source_frame(b) IS FALSE,'current quantity invalidates the preview';
        UPDATE public.products SET stock_quantity=0 WHERE id=p;
        ASSERT jumia_stock_private.recheck_source_frame(b) IS FALSE,'reverting quantity is not proof of the same short read set';
      ELSE
        ASSERT jumia_stock_private.prepare_source_frame(b) IS FALSE,cases;
        ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.source_frame WHERE batch_id=b),cases;
      END IF;
      ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch_member WHERE batch_id=b),'preview must never seed claimable work';
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
  END LOOP;
END $$;
SELECT 'ok - private Jumia stock source frame binds exact targets, holds cross-namespace duplicates, and rolls back late previews';
ROLLBACK;
