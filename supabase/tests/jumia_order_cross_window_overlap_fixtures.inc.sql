CREATE TEMP TABLE overlap_fixture(
  scenario text PRIMARY KEY, owner_id uuid DEFAULT gen_random_uuid(), merchant_id uuid DEFAULT gen_random_uuid(),
  integration_id uuid DEFAULT gen_random_uuid(), grant_id uuid DEFAULT gen_random_uuid()
);
INSERT INTO overlap_fixture(scenario) VALUES
  ('unchanged'),('changed_items'),('changed_order'),('added_item'),('removed_item'),('legacy'),('cache_drift'),
  ('drift_after_import'),('drift_after_cache'),('tax_context_drift');

CREATE FUNCTION pg_temp.seed_overlap_scopes(first_upper timestamptz) RETURNS void LANGUAGE plpgsql AS $$
DECLARE f pg_temp.overlap_fixture;
BEGIN
  -- Create real scopes; all receipts come from the private/signed operations.
  FOR f IN SELECT * FROM overlap_fixture ORDER BY scenario LOOP
    INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
      VALUES(f.owner_id,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
        f.owner_id||'@example.test',now(),now(),'{}','{}');
    PERFORM set_config('app.audit_actor_user_id',f.owner_id::text,true);
    INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features,vat_registration_status)
      VALUES(f.merchant_id,f.owner_id,f.owner_id||'@example.test','Overlap fixture',f.owner_id::text,'pro','[]',
        CASE WHEN f.scenario IN ('changed_order','tax_context_drift') THEN 'registered' ELSE 'not_registered' END);
    INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
      VALUES(f.grant_id,f.merchant_id,repeat('c',64),repeat('s',64),clock_timestamp()+interval '1 hour',1);
    INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
      connection_method,jumia_authorization_id,last_sync_at,sync_config)
      VALUES(f.integration_id,f.merchant_id,'jumia','overlap-shop','overlap-market','NG',true,'self_authorization',
        f.grant_id,first_upper-interval '1 hour','{"orders":true}');
  END LOOP;
END $$;

CREATE FUNCTION pg_temp.seed_overlap_drifts() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  f pg_temp.overlap_fixture; shared_key text; canonical uuid;
  prior_claims text:=current_setting('request.jwt.claims',true);
  prior_subject text:=current_setting('request.jwt.claim.sub',true);
  prior_role text:=current_setting('request.jwt.claim.role',true);
BEGIN
  FOR f IN SELECT * FROM overlap_fixture WHERE scenario IN ('legacy','cache_drift','tax_context_drift') LOOP
    shared_key:='overlap-'||f.integration_id;
    IF f.scenario='cache_drift' THEN
      UPDATE public.jumia_orders SET status='legacy-edit' WHERE jumia_order_id=shared_key;
    ELSIF f.scenario='tax_context_drift' THEN
      PERFORM set_config('app.audit_actor_user_id',f.owner_id::text,true);
      UPDATE public.merchants SET vat_registration_status='not_registered' WHERE id=f.merchant_id;
    ELSE
      canonical:=gen_random_uuid();
      -- Only this synthetic legacy seed acts on behalf of its existing merchant owner.
      PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.owner_id)::text,true);
      PERFORM set_config('request.jwt.claim.sub',f.owner_id::text,true);
      PERFORM set_config('request.jwt.claim.role','authenticated',true);
      INSERT INTO public.orders(id,merchant_id,order_number,total,external_source,external_id,tracking_token,import_metadata)
        VALUES(canonical,f.merchant_id,'JUMIA-'||shared_key,1,'jumia',shared_key,'legacy-tracking',
          jsonb_build_object('platform','jumia','shopId','overlap-shop','marketplaceKey','overlap-market','jumiaOrderId',shared_key));
      PERFORM set_config('request.jwt.claims',coalesce(prior_claims,''),true);
      PERFORM set_config('request.jwt.claim.sub',coalesce(prior_subject,''),true);
      PERFORM set_config('request.jwt.claim.role',coalesce(prior_role,''),true);
      INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_order_number,jumia_shop_id,marketplace_key,status,
        items,total_amount,currency,baci_order_id,notification_sent)
        VALUES(f.merchant_id,shared_key,shared_key,'overlap-shop','overlap-market','pending','[]',1,'NGN',canonical,true);
    END IF;
  END LOOP;
END $$;
