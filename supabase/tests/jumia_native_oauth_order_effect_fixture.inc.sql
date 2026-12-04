-- Reusable disposable fixture: actual OAuth enrollment, observation, checkpoint and manifest.
CREATE FUNCTION pg_temp.native_effect_observation(s jsonb, ttl bigint) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(s);
  id uuid:=(permit->>'leaseId')::uuid; sampled bigint;
BEGIN
  ASSERT id IS NOT NULL;
  PERFORM pg_sleep_for(interval '2 milliseconds');
  sampled:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',id,'scope',s,
    'shopId',s->'shopId','orderCountries','["KE","NG"]'::jsonb,'stockMarketplace',NULL,
    'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+ttl)));
  RETURN id;
END $$;

CREATE FUNCTION pg_temp.native_oauth_effect_seed(p_ttl bigint DEFAULT 10000,p_count integer DEFAULT 2)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  binding bytea:=sha256('synthetic effect binding'::bytea);
  envelope bytea:=sha256('synthetic effect envelope'::bytea); sampled timestamptz;
  scope jsonb; receipt jsonb; member jsonb; members jsonb:='[]'; imports jsonb:='[]';
  n integer; k integer; country_code text; order_key text; currency text;
  seen text:='2004-01-01T12:36:00.000001Z'; created text:='2004-01-01T12:35:00Z';
  fingerprint text:='v1:sha256:'||repeat('b',64); item_id text;
  lines jsonb; raw_items jsonb; authorities jsonb; projection jsonb; frame jsonb;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','OAuth effect fixture',u::text,'pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(i,m,'jumia',s::text,'oauth','GH',true,'oauth',NULL,'2099-01-01Z','{"orders":true}');
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
    sealed_sha256,verified_at,expires_at,token_expires_at)
    VALUES(e,f,m,'production',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,envelope)=f;
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','production',
    'connectionType','oauth','familyId',f,'grantRevision','1');
  ASSERT jumia_order_private.record_native_oauth_order_authority(pg_temp.native_effect_observation(scope,10000),scope);
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,pg_temp.native_effect_observation(scope,10000),'2004-01-01T12:34:56Z');
  receipt:=jumia_order_private.open_native_oauth_order_selection(i,pg_temp.native_effect_observation(scope,p_ttl),'2004-01-01T12:40:00Z');
  ASSERT receipt IS NOT NULL;
  FOR n IN 1..p_count LOOP
    country_code:=(ARRAY['NG','KE'])[n]; currency:=(ARRAY['NGN','KES'])[n];
    order_key:='oauth-effect-'||lower(country_code);
    member:=jsonb_build_object('orderId',order_key,'updatedAt',seen,'listingFingerprint',fingerprint,
      'totalItems',n,'countryCode',country_code);
    members:=members||jsonb_build_array(member);
    lines:='[]'; raw_items:='[]'; authorities:='[]';
    FOR k IN 1..n LOOP
      item_id:=country_code||'-item-'||k;
      lines:=lines||jsonb_build_array(jsonb_build_object('name','Fixture item','price',1.005,'quantity',1,
        'line_id',k,'line_extension_amount',1.005,'product_id',NULL,'image_url','https://example.test/item.png',
        'item_description','Fixture item',
        'sellers_item_id','SKU','fulfillment_data',jsonb_build_object('source_platform','jumia',
        'jumia_order_item_id',item_id,'seller_sku','SKU','status','pending')));
      raw_items:=raw_items||jsonb_build_array(jsonb_build_object('id',item_id,'product',
        '{"name":"Fixture item","sellerSku":"SKU","imageUrl":"https://example.test/item.png"}'::jsonb,
        'status','pending','itemPrice',2,'paidPrice',1.005));
      authorities:=authorities||jsonb_build_array(jsonb_build_object('orderItemId',item_id,'shopId',s,'countryCode',country_code));
    END LOOP;
    projection:=jsonb_build_object('order_number','JUMIA-PROVIDER-NUMBER-'||n,'customer_name','Fixture Buyer',
      'customer_email','jumia-'||order_key||'@marketplace.usebaci.local','customer_phone','',
      'shipping_status','pending','payment_status','unpaid',
      'total',n,'subtotal',n,'shipping_fee',0,'tax_amount',0,'discount_amount',0,'currency',currency,
      'original_currency',currency,'original_total',n,'notes','Synthetic import','created_at',created,'updated_at',seen,
      'shipping_address','{"address":"Road","address_line1":"Road","city":"City","state":"Region","postal_code":"","country":"Country"}'::jsonb,
      'jumia_order_number','provider-number-'||n,'jumia_status','pending','expected_item_count',n);
    frame:=jsonb_build_object('jumia_order_number','provider-number-'||n,'status','pending','customer_name','Fixture Buyer',
      'customer_phone','','shipping_address',
      '{"firstName":"Fixture","lastName":"Buyer","address":"Road","city":"City","postalCode":"","ward":"","region":"Region","countryName":"Country"}'::jsonb,
      'items',raw_items,'total_amount',n,'currency',currency,'created_at_jumia',created);
    imports:=imports||jsonb_build_array(jsonb_build_object('leaseId',receipt->'leaseId','orderId',order_key,
      'listingFingerprint',fingerprint,'projection',projection,'items',lines,'cacheFrame',frame,'effectScope',
      jsonb_build_object('shopId',s,'countryCode',country_code,'itemAuthorities',authorities)));
  END LOOP;
  ASSERT jumia_order_private.attest_native_oauth_order_window(jsonb_build_object(
    'leaseId',receipt->'leaseId','credentialVersion',receipt->'credentialVersion',
    'scope',jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','production',
      'marketplaceKey','oauth','countryCode',NULL,'authorizationId',NULL,'oauthAuthority',receipt->'oauthAuthority'),
    'priorCursor',receipt->'priorCursor','updatedAfter',receipt->'updatedAfter','updatedBefore',receipt->'checkpoint',
    'members',members))->>'status'='ready';
  RETURN imports;
END $$;
