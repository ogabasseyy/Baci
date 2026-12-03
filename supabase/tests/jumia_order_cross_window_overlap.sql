-- Use only in an isolated database: the two real cursor commits are essential.
-- Each pass constructs a fresh synthetic provider projection/items from literals.
SET TIME ZONE 'UTC';
SET plpgsql.check_asserts=on;
SET request.method='POST';

CREATE TEMP TABLE overlap_fixture(
  scenario text PRIMARY KEY, owner_id uuid DEFAULT gen_random_uuid(), merchant_id uuid DEFAULT gen_random_uuid(),
  integration_id uuid DEFAULT gen_random_uuid(), grant_id uuid DEFAULT gen_random_uuid()
);
INSERT INTO overlap_fixture(scenario) VALUES
  ('unchanged'),('changed_items'),('changed_order'),('added_item'),('removed_item'),('legacy'),('cache_drift'),
  ('drift_after_import'),('drift_after_cache'),('tax_context_drift');

DO $overlap$
DECLARE
  f overlap_fixture; pass integer; n integer; item_count integer; lease_key uuid; canonical uuid; original uuid; original_token text;
  original_order_xmin xid; original_child_id uuid; original_child_xmin xid; original_attempt uuid; attempt uuid;
  current_order_xmin xid; current_child_xmin xid; current_cache_xmin xid;
  first_upper timestamptz:=date_trunc('second',clock_timestamp())-interval '5 minutes';
  second_upper timestamptz:=first_upper+interval '3 minutes';
  prior timestamptz; checkpoint timestamptz; provider_updated timestamptz; provider_created timestamptz;
  shared_key text; external_key text; provider_title text; ship_state text; vendor_status text; paid numeric;
  wire_digest text; original_digest text; original_updated text; updated_text text; created_text text;
  raw_listing text; raw_item jsonb; observed_listing jsonb; observed_items jsonb;
  binding jsonb; projection jsonb; cache jsonb; frame jsonb; frame_items jsonb; claims jsonb; result jsonb; send jsonb; issued numeric;
  bound_schema boolean:=to_regprocedure('jumia_order_private.import_work_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb)') IS NOT NULL;
  split_drift boolean;
  should_hold boolean; blockers text[]:='{}';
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

  FOR pass IN 1..2 LOOP
    checkpoint:=CASE WHEN pass=1 THEN first_upper ELSE second_upper END;
    FOR f IN SELECT * FROM overlap_fixture ORDER BY (scenario='tax_context_drift') DESC,scenario LOOP
      PERFORM set_config('app.audit_actor_user_id',f.owner_id::text,true);
      shared_key:='overlap-'||f.integration_id;
      should_hold:=f.scenario IN ('legacy','cache_drift','added_item','removed_item','tax_context_drift');
      original:=NULL; original_token:=NULL; original_attempt:=NULL;
      IF pass=2 THEN
        SELECT o.id,o.tracking_token,o.xmin,c.id,c.xmin INTO original,original_token,original_order_xmin,original_child_id,original_child_xmin
        FROM public.orders o LEFT JOIN public.order_items c ON c.order_id=o.id
          WHERE o.merchant_id=f.merchant_id AND o.external_source='jumia' AND o.external_id=shared_key;
        ASSERT original IS NOT NULL,'first committed source order missing: '||f.scenario;
        SELECT attempt_id INTO original_attempt FROM jumia_order_private.notification_receipt WHERE order_id=shared_key;
        ASSERT (original_attempt IS NOT NULL)=(f.scenario<>'legacy');
        SELECT wm.listing_fingerprint,wm.updated_at_text INTO original_digest,original_updated
          FROM jumia_order_private.work_member wm JOIN jumia_order_private.work_window w ON w.id=wm.window_id
          WHERE w.integration_id=f.integration_id AND w.finished_at IS NOT NULL AND wm.order_id=shared_key;
      END IF;
      SELECT last_sync_at INTO prior FROM public.marketplace_integrations WHERE id=f.integration_id;
      lease_key:=jumia_order_private.open_work_window(f.integration_id,'staging',checkpoint,clock_timestamp()+interval '4 minutes');
      ASSERT lease_key IS NOT NULL,'could not lease phase '||pass||': '||f.scenario;
      observed_listing:='[]'::jsonb;
      IF pass=1 AND f.scenario='legacy' THEN
        -- The legacy row is introduced separately, never into the trusted first manifest.
        n:=0;
      ELSE
        n:=CASE WHEN pass=1 THEN 1 ELSE 2 END;
      END IF;
      FOR member IN 1..n LOOP
        external_key:=CASE WHEN member=1 THEN shared_key ELSE 'new-'||f.integration_id END;
        provider_updated:=CASE WHEN member=2 THEN first_upper+interval '1 minute'
          ELSE first_upper-interval '2 minutes' END;
        updated_text:=to_char(provider_updated,'YYYY-MM-DD"T"HH24:MI:SS"Z"');
        provider_created:=CASE WHEN member=2 THEN first_upper+interval '30 seconds' ELSE first_upper-interval '15 minutes' END;
        created_text:=to_char(provider_created,'YYYY-MM-DD"T"HH24:MI:SS"Z"');
        vendor_status:=CASE WHEN pass=2 AND member=1 AND f.scenario='changed_order' THEN 'shipped' ELSE 'pending' END;
        paid:=CASE WHEN vendor_status='shipped' THEN 200
          WHEN f.scenario IN ('changed_order','tax_context_drift') AND member=1 THEN 100 ELSE 1 END;
        item_count:=CASE WHEN member=1 AND ((pass=1 AND f.scenario='removed_item') OR (pass=2 AND f.scenario='added_item')) THEN 2 ELSE 1 END;
        -- Canonical JSON of a freshly observed, synthetic parsed listing.
        -- The field sequence below is the v1 stable key order, not jsonb's.
        raw_listing:=format('{"country":{"code":"NG","currencyCode":"NGN","name":"Nigeria"},"createdAt":%s,'||
          '"deliveryOption":"standard","hasItemsFulfilledByJumia":false,"hasMultipleStatus":false,"id":%s,"isPrepayment":true,'||
          '"number":%s,"packedItems":0,"shippingAddress":{"address":"Fixture Road","city":"Lagos","countryName":"Nigeria",'||
          '"firstName":"Fixture","lastName":"Overlap","region":"Lagos"},"shopIds":["overlap-shop"],"status":%s,'||
          '"totalAmount":{"currency":"NGN","value":%s},"totalAmountLocal":{"currency":"NGN","value":%s},"totalItems":%s,"updatedAt":%s}',
          to_jsonb(created_text),to_jsonb(external_key),to_jsonb(external_key),to_jsonb(vendor_status),paid,paid,item_count,to_jsonb(updated_text));
        wire_digest:='v1:sha256:'||encode(sha256(convert_to('jumia-order-listing/v1','UTF8')||decode('00','hex')||
          convert_to(raw_listing,'UTF8')),'hex');
        observed_listing:=observed_listing||jsonb_build_array(jsonb_build_object('orderId',external_key,'updatedAt',updated_text,
          'listingFingerprint',wire_digest,'totalItems',item_count));
      END LOOP;
      binding:=jsonb_build_object('leaseId',lease_key,'credentialVersion','1','priorCursor',prior,
        'updatedAfter',to_char(prior-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'updatedBefore',to_char(checkpoint,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'scope',jsonb_build_object('merchantId',f.merchant_id,'integrationId',f.integration_id,'authorizationId',f.grant_id,
          'environment','staging','shopId','overlap-shop','marketplaceKey','overlap-market','countryCode','NG'),
        'members',observed_listing);
      result:=jumia_order_private.attest_work_window(binding);
      IF pass=2 AND should_hold AND result IS NULL THEN
        ASSERT NOT jumia_order_private.finish_work_window(lease_key,checkpoint);
        RAISE NOTICE 'Cross-window case %: unproven or changed provenance held before import',f.scenario;
        CONTINUE;
      END IF;
      ASSERT result->>'status'='ready','fresh listing could not be attested: '||f.scenario;
      IF pass=2 THEN
        ASSERT result#>>'{members,0,status}'='pending',
          'cross-window overlap was completed without a fresh vendor item read: '||f.scenario;
        ASSERT prior=first_upper AND (observed_listing#>>'{0,updatedAt}')::timestamptz>=first_upper-interval '10 minutes';
        IF NOT should_hold THEN
          ASSERT observed_listing#>>'{0,updatedAt}'=original_updated,'fixture must not rely on a bumped timestamp';
          ASSERT ((observed_listing#>>'{0,listingFingerprint}')=original_digest)=(f.scenario NOT IN ('changed_order','added_item')),
            'fixture must distinguish same-listing child drift from changed listing content';
        END IF;
      END IF;
      -- Import the unrelated new order first; it cannot excuse a held overlap.
      FOR member IN REVERSE n..1 LOOP
        external_key:=observed_listing#>>ARRAY[(member-1)::text,'orderId'];
        updated_text:=observed_listing#>>ARRAY[(member-1)::text,'updatedAt'];
        wire_digest:=observed_listing#>>ARRAY[(member-1)::text,'listingFingerprint'];
        item_count:=(observed_listing#>>ARRAY[(member-1)::text,'totalItems'])::integer;
        provider_created:=CASE WHEN member=2 THEN first_upper+interval '30 seconds' ELSE first_upper-interval '15 minutes' END;
        created_text:=to_char(provider_created,'YYYY-MM-DD"T"HH24:MI:SS"Z"');
        ship_state:=CASE WHEN pass=2 AND member=1 AND f.scenario='changed_order' THEN 'shipped' ELSE 'pending' END;
        vendor_status:=CASE WHEN ship_state='shipped' THEN 'shipped' ELSE 'pending' END;
        paid:=CASE WHEN ship_state='shipped' THEN 200
          WHEN f.scenario IN ('changed_order','tax_context_drift') AND member=1 THEN 100 ELSE 1 END;
        provider_title:=CASE WHEN pass=2 AND member=1 AND f.scenario IN ('changed_items','changed_order','tax_context_drift')
          THEN 'Fresh item title' ELSE 'Provider item title' END;
        -- Re-read synthetic item data without copying an older receipt's JSON.
        raw_item:=jsonb_build_object('id',external_key||'-line','shopId','overlap-shop','country',jsonb_build_object('code','NG'),
          'product',jsonb_build_object('name',provider_title),'paidPrice',paid);
        ASSERT raw_item->>'shopId'='overlap-shop' AND raw_item#>>'{country,code}'='NG';
        observed_items:=jsonb_build_array(jsonb_build_object('name',raw_item#>>'{product,name}','price',raw_item->'paidPrice',
          'quantity',1,'line_id',1,'line_extension_amount',raw_item->'paidPrice','image_url',NULL,
          'item_description',raw_item#>>'{product,name}','sellers_item_id','SKU',
          'fulfillment_data',jsonb_build_object('source_platform','jumia','jumia_order_item_id',raw_item->>'id','seller_sku','SKU','status',vendor_status)));
        IF item_count=2 THEN
          observed_items:=observed_items||jsonb_build_array(jsonb_build_object('name','Other independently observed item','price',1,
            'quantity',1,'line_id',2,'line_extension_amount',1,'image_url',NULL,
            'item_description','Other independently observed item','sellers_item_id','SKU-2',
            'fulfillment_data',jsonb_build_object('source_platform','jumia','jumia_order_item_id',external_key||'-second',
              'seller_sku','SKU-2','status',vendor_status)));
        END IF;
        projection:=jsonb_build_object('order_number','JUMIA-'||external_key,'customer_name','Overlap fixture',
          'customer_email',external_key||'@example.test','customer_phone','','shipping_status',ship_state,'payment_status','paid',
          'total',paid,'subtotal',paid,'shipping_fee',0,'tax_amount',0,'discount_amount',0,'currency','NGN',
          'original_currency','NGN','original_total',paid,'notes','Synthetic order',
          'shipping_address','{"address":"Fixture Road","address_line1":"Fixture Road","city":"Lagos","state":"Lagos","postal_code":"","country":"Nigeria"}'::jsonb,
          'created_at',created_text,'updated_at',updated_text,'jumia_order_number',external_key,'jumia_status',vendor_status,'expected_item_count',item_count);
        SELECT jsonb_agg(jsonb_build_object('id',it#>'{fulfillment_data,jumia_order_item_id}',
          'product',jsonb_build_object('name',it->'name','sellerSku',it->'sellers_item_id','imageUrl',NULL),
          'status',it#>'{fulfillment_data,status}','itemPrice',it->'price','paidPrice',it->'price') ORDER BY x.n)
          INTO frame_items FROM jsonb_array_elements(observed_items) WITH ORDINALITY x(it,n);
        frame:=jsonb_build_object('jumia_order_number',external_key,'status',vendor_status,'customer_name','Overlap fixture',
          'customer_phone','','shipping_address','{"firstName":"Fixture","lastName":"Overlap","address":"Fixture Road","city":"Lagos",
            "postalCode":"","ward":"","region":"Lagos","countryName":"Nigeria"}'::jsonb,
          'items',frame_items,'total_amount',paid,'currency','NGN','created_at_jumia',created_text);
        -- This negative control simulates an old owner-only split import already
        -- present during migration; it still cannot take the new cache authority.
        split_drift:=pass=2 AND member=1 AND f.scenario='drift_after_import';
        IF bound_schema AND NOT split_drift THEN
          result:=jumia_order_private.import_work_member_with_cache(lease_key,external_key,wire_digest,projection,observed_items,frame);
        ELSE
          result:=jumia_order_private.import_work_member(lease_key,external_key,wire_digest,projection,observed_items);
        END IF;
        canonical:=(result->>'canonicalId')::uuid;
        IF pass=2 AND member=1 AND should_hold THEN
          ASSERT result IS NULL,'legacy/conflicting evidence was blessed: '||f.scenario;
          ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_import r JOIN jumia_order_private.lease l
            ON l.work_window_id=r.window_id WHERE l.id=lease_key AND r.order_id=shared_key);
          IF f.scenario IN ('added_item','removed_item') THEN
            ASSERT (SELECT count(*)=CASE WHEN f.scenario='removed_item' THEN 2 ELSE 1 END FROM public.order_items WHERE order_id=original);
          ELSIF f.scenario='tax_context_drift' THEN
            ASSERT EXISTS(SELECT FROM public.order_items WHERE id=original_child_id AND name='Provider item title' AND vat_amount=7.50)
              AND EXISTS(SELECT FROM public.order_tax_subtotals WHERE order_id=original AND taxable_amount=100 AND tax_amount=7.50);
          END IF;
          RAISE NOTICE 'Cross-window case %: unproven or changed provenance held',f.scenario;
          CONTINUE;
        END IF;
        IF pass=2 AND member=1 AND canonical IS NULL THEN
          ASSERT NOT jumia_order_private.finish_work_window(lease_key,checkpoint),'a blocked overlap advanced the cursor';
          blockers:=array_append(blockers,f.scenario);
          RAISE NOTICE 'Cross-window case %: new order imported, fresh native overlap held, cursor unchanged',f.scenario;
          CONTINUE;
        END IF;
        ASSERT canonical IS NOT NULL,'first or unrelated new order failed: '||f.scenario;
        IF pass=2 AND member=1 THEN
          ASSERT canonical=original AND (SELECT tracking_token=original_token FROM public.orders WHERE id=canonical);
          ASSERT EXISTS(SELECT FROM public.order_items WHERE id=original_child_id AND order_id=canonical AND name=provider_title);
          IF f.scenario='changed_order' THEN
            ASSERT EXISTS(SELECT FROM public.order_items WHERE id=original_child_id AND price=100 AND line_extension_amount=100 AND vat_amount=7.50),
              'provider change rewrote a VAT-bearing canonical line';
            ASSERT EXISTS(SELECT FROM public.order_tax_subtotals WHERE order_id=canonical AND taxable_amount=100 AND tax_amount=7.50);
          END IF;
          ASSERT (SELECT count(*)=item_count FROM public.order_items WHERE order_id=canonical);
          ASSERT EXISTS(SELECT FROM public.orders WHERE id=canonical AND shipping_status='pending'
            AND total=CASE WHEN f.scenario='changed_order' THEN 100 ELSE 1 END
            AND payment_status='paid' AND order_number='JUMIA-'||external_key),
            'provider refresh overwrote merchant-managed canonical order fields';
          IF f.scenario='unchanged' THEN ASSERT EXISTS(SELECT FROM public.orders WHERE id=canonical AND xmin=original_order_xmin)
            AND EXISTS(SELECT FROM public.order_items WHERE id=original_child_id AND xmin=original_child_xmin); END IF;
          -- Lose the committed import ACK. Recovery must read the same exact
          -- physical import receipt, with the original delivery still confirmed.
          SELECT o.xmin,c.xmin INTO current_order_xmin,current_child_xmin
            FROM public.orders o JOIN public.order_items c ON c.order_id=o.id WHERE o.id=canonical;
          COMMIT;
          PERFORM set_config('app.audit_actor_user_id',f.owner_id::text,true);
          ASSERT jumia_order_private.attest_work_window(binding)#>>'{members,0,status}'
            =CASE WHEN bound_schema AND NOT split_drift THEN 'completed' ELSE 'pending' END;
          IF bound_schema AND NOT split_drift THEN
            ASSERT jumia_order_private.import_work_member_with_cache(lease_key,external_key,wire_digest,projection,observed_items,frame)=result;
          ELSE
            ASSERT jumia_order_private.import_work_member(lease_key,external_key,wire_digest,projection,observed_items)=result;
          END IF;
          ASSERT EXISTS(SELECT FROM public.orders WHERE id=canonical AND xmin=current_order_xmin)
            AND EXISTS(SELECT FROM public.order_items WHERE order_id=canonical AND xmin=current_child_xmin);
          IF split_drift THEN
            COMMIT;
            UPDATE public.jumia_orders SET status='concurrent-legacy-edit' WHERE jumia_order_id=shared_key;
            COMMIT;
            PERFORM set_config('app.audit_actor_user_id',f.owner_id::text,true);
            IF bound_schema THEN
              ASSERT jumia_order_private.import_work_member_with_cache(lease_key,external_key,wire_digest,projection,observed_items,frame) IS NULL;
            END IF;
          END IF;
        END IF;
        cache:=frame||jsonb_build_object('merchant_id',f.merchant_id,'jumia_order_id',external_key,
          'jumia_shop_id','overlap-shop','marketplace_key','overlap-market','baci_order_id',canonical,'notification_sent',false);
        issued:=floor(extract(epoch FROM clock_timestamp()));
        claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',lease_key,
          'environment','staging','order_id',external_key,'canonical_id',canonical,'iat',issued,'exp',issued+15);
        PERFORM set_config('request.jwt.claims',(claims||'{"operation":"cache"}'::jsonb)::text,true);
        SET LOCAL SESSION AUTHORIZATION authenticator;
        SET LOCAL ROLE jumia_order_scheduler;
        IF split_drift THEN
          ASSERT NOT public.write_jumia_order_scheduler_cache(lease_key,cache),'signed cache write overwrote committed legacy drift';
          SET LOCAL ROLE NONE;
          SET LOCAL SESSION AUTHORIZATION DEFAULT;
          ASSERT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id=external_key AND status='concurrent-legacy-edit');
          ASSERT (SELECT attempt_id=original_attempt FROM jumia_order_private.notification_receipt WHERE order_id=external_key);
          should_hold:=true;
          CONTINUE;
        END IF;
        ASSERT public.write_jumia_order_scheduler_cache(lease_key,cache);
        IF pass=2 AND member=1 THEN
          SET LOCAL ROLE NONE;
          SET LOCAL SESSION AUTHORIZATION DEFAULT;
          SELECT xmin INTO current_cache_xmin FROM public.jumia_orders WHERE jumia_order_id=external_key;
          COMMIT;
          IF f.scenario='drift_after_cache' THEN
            UPDATE public.order_items SET name='Merchant changed an item after cache commit' WHERE id=original_child_id;
            COMMIT;
          END IF;
          PERFORM set_config('app.audit_actor_user_id',f.owner_id::text,true);
          PERFORM set_config('request.jwt.claims',(claims||'{"operation":"cache"}'::jsonb)::text,true);
          SET LOCAL SESSION AUTHORIZATION authenticator;
          SET LOCAL ROLE jumia_order_scheduler;
          IF f.scenario='drift_after_cache' THEN
            ASSERT NOT public.write_jumia_order_scheduler_cache(lease_key,cache),'lost ACK adopted a committed item revision';
            SET LOCAL ROLE NONE;
            SET LOCAL SESSION AUTHORIZATION DEFAULT;
            ASSERT (SELECT xmin=current_cache_xmin FROM public.jumia_orders WHERE jumia_order_id=external_key);
            ASSERT (SELECT attempt_id=original_attempt FROM jumia_order_private.notification_receipt WHERE order_id=external_key);
            should_hold:=true;
            CONTINUE;
          END IF;
          ASSERT public.write_jumia_order_scheduler_cache(lease_key,cache),'lost committed cache ACK did not read back';
        END IF;
        PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_claim"}'::jsonb)::text,true);
        send:=public.write_jumia_order_scheduler_notification(lease_key,external_key,canonical,NULL);
        IF pass=2 AND member=1 THEN
          ASSERT send='{"status":"delivered"}'::jsonb,'overlap attempted a duplicate send';
        ELSE
          attempt:=(send->>'attemptId')::uuid;
          ASSERT attempt IS NOT NULL;
          PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_confirm"}'::jsonb)::text,true);
          ASSERT public.write_jumia_order_scheduler_notification(lease_key,external_key,canonical,attempt)='{"status":"delivered"}'::jsonb;
        END IF;
        SET LOCAL ROLE NONE;
        SET LOCAL SESSION AUTHORIZATION DEFAULT;
        IF pass=2 AND member=1 THEN
          ASSERT (SELECT attempt_id=original_attempt FROM jumia_order_private.notification_receipt WHERE order_id=external_key);
          ASSERT (SELECT status=vendor_status AND total_amount=paid AND items#>>'{0,paidPrice}'=paid::text AND xmin=current_cache_xmin
            FROM public.jumia_orders WHERE jumia_order_id=external_key),'lost ACK rewrote cache or fresh provider fields were dropped';
        END IF;
      END LOOP;
      IF pass=1 OR (NOT should_hold AND NOT f.scenario=ANY(blockers)) THEN
        ASSERT jumia_order_private.finish_work_window(lease_key,checkpoint),'complete window held: '||f.scenario;
        ASSERT (SELECT last_sync_at=checkpoint FROM public.marketplace_integrations WHERE id=f.integration_id);
      ELSE
        ASSERT NOT jumia_order_private.finish_work_window(lease_key,checkpoint);
        ASSERT (SELECT last_sync_at=prior FROM public.marketplace_integrations WHERE id=f.integration_id);
      END IF;
    END LOOP;
    IF pass=1 THEN
      COMMIT;
      FOR f IN SELECT * FROM overlap_fixture WHERE scenario IN ('legacy','cache_drift','tax_context_drift') LOOP
        shared_key:='overlap-'||f.integration_id;
        IF f.scenario='cache_drift' THEN
          UPDATE public.jumia_orders SET status='legacy-edit' WHERE jumia_order_id=shared_key;
        ELSIF f.scenario='tax_context_drift' THEN
          PERFORM set_config('app.audit_actor_user_id',f.owner_id::text,true);
          UPDATE public.merchants SET vat_registration_status='not_registered' WHERE id=f.merchant_id;
        ELSE
          canonical:=gen_random_uuid();
          INSERT INTO public.orders(id,merchant_id,order_number,total,external_source,external_id,tracking_token,import_metadata)
            VALUES(canonical,f.merchant_id,'JUMIA-'||shared_key,1,'jumia',shared_key,'legacy-tracking',
              jsonb_build_object('platform','jumia','shopId','overlap-shop','marketplaceKey','overlap-market','jumiaOrderId',shared_key));
          INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_order_number,jumia_shop_id,marketplace_key,status,
            items,total_amount,currency,baci_order_id,notification_sent)
            VALUES(f.merchant_id,shared_key,shared_key,'overlap-shop','overlap-market','pending','[]',1,'NGN',canonical,true);
        END IF;
      END LOOP;
      COMMIT;
    END IF;
  END LOOP;
  ASSERT cardinality(blockers)=0,'native cross-window overlap refused fresh reassessment: '||array_to_string(blockers,', ');
END $overlap$;
\echo Jumia successive windows: fresh overlap items, preserved delivery, mixed new order and negative provenance controls passed
