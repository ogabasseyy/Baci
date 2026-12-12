-- Synthetic owner fixtures. Registered replay rolls back; only the socket
-- harness commits a fixture to check discarded acknowledgement.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;

CREATE FUNCTION pg_temp.automatic_stock_preview(
  i public.marketplace_integrations, p_authority uuid, p_maps uuid[], p_sids uuid[], p_stocks integer[],
  p_label text DEFAULT 'synthetic stock source'
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE b uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); p uuid:=gen_random_uuid();
  t timestamptz:=clock_timestamp(); targets jsonb; wire jsonb;
BEGIN
  SELECT jsonb_agg(jsonb_build_object('mappingId',m.id,'localProductId',m.product_id,'localVariantId',m.variant_id,
      'sellerSku',m.jumia_seller_sku,'referenceId',m.jumia_product_id,'outboundSid',u.sid) ORDER BY m.id),
    jsonb_agg(jsonb_build_object('mappingId',m.id,'sellerSku',m.jumia_seller_sku,'id',u.sid,'stock',u.stock) ORDER BY m.id)
    INTO targets,wire FROM unnest(p_maps,p_sids,p_stocks) AS u(mapping,sid,stock)
    JOIN public.jumia_product_mappings m ON m.id=u.mapping;
  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
  VALUES(b,l,p,t+interval '50 seconds',t+interval '20 seconds','staging',i.merchant_id,i.id,i.shop_id::uuid,
    'jumia-ng',i.connection_method,1,sha256(convert_to(wire::text,'UTF8')));
  INSERT INTO jumia_stock_private.source_approval(batch_id,lease_id,proof_id,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,authorization_id,oauth_family_id,country_code,
    observed_at,expires_at,receipt_sha256,targets)
  VALUES(b,l,p,'staging',i.merchant_id,i.id,i.shop_id::uuid,'jumia-ng',i.connection_method,1,
    i.jumia_authorization_id,CASE WHEN i.connection_method='oauth' THEN p_authority END,'NG',t,t+interval '20 seconds',
    sha256(convert_to(p_label,'UTF8')),targets);
  ASSERT jumia_stock_private.prepare_source_frame(b),'fixture must capture a real exact source frame';
  RETURN b;
END $$;

CREATE FUNCTION pg_temp.automatic_stock_wire(p_batch uuid)
RETURNS text LANGUAGE sql AS $$
  SELECT encode(sha256(convert_to('{"products":['||string_agg(
    format('{"sellerSku":%s,"id":%s,"stock":%s}',to_json(w.item->>'sellerSku'),to_json(w.item->>'id'),w.item->>'stock'),
    ',' ORDER BY w.pos)||']}','UTF8')),'hex')
  FROM jumia_stock_private.source_frame f
  CROSS JOIN LATERAL jsonb_array_elements(f.wire_products) WITH ORDINALITY AS w(item,pos)
  WHERE f.batch_id=p_batch
$$;

CREATE FUNCTION pg_temp.automatic_stock_settle(p_batch uuid,p_outcome text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE b jumia_stock_private.batch; feed uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); members jsonb;
BEGIN
  SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE id=p_batch;
  ASSERT jumia_stock_private.record_acceptance(b.id,b.lease_id,b.attempt_id,feed);
  INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at)
    VALUES(b.id,l,clock_timestamp()+interval '20 seconds');
  SELECT jsonb_agg(jsonb_build_object('mappingId',mapping_id,'sellerSku',seller_sku,'productId',product_id,
    'stock',stock,'outcome',p_outcome)) INTO members FROM jumia_stock_private.batch_member WHERE batch_id=b.id;
  ASSERT jumia_stock_private.settle_feed(b.id,l,b.attempt_id,feed,members);
END $$;

CREATE FUNCTION pg_temp.automatic_stock_assert_denied(p_batch uuid,p_authority uuid,p_case text DEFAULT '')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE b jumia_stock_private.batch; n numeric:=floor(extract(epoch FROM clock_timestamp()));
  slots bigint:=(SELECT count(*) FROM jumia_quota_private.slots); r jsonb;
BEGIN
  SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE id=p_batch;
  r:=jumia_stock_private.commit_automatic_stock_attempt(
    CASE WHEN p_case='batch' THEN gen_random_uuid() ELSE b.id END,
    CASE WHEN p_case='lease' THEN gen_random_uuid() ELSE b.lease_id END,
    CASE WHEN p_case='proof' THEN gen_random_uuid() ELSE b.proof_id END,
    CASE WHEN p_case='authority' THEN gen_random_uuid() ELSE p_authority END,gen_random_uuid(),n,
    CASE WHEN p_case='expired permit' THEN n-1 ELSE n+15 END,
    CASE WHEN p_case='wire' THEN repeat('0',64) ELSE pg_temp.automatic_stock_wire(b.id) END);
  ASSERT r IS NULL,p_case||' incorrectly admitted an automatic POST';
  ASSERT (SELECT state='new' AND attempt_id IS NULL AND quota_jti IS NULL
    FROM jumia_stock_private.batch WHERE id=b.id),p_case||' changed denied batch';
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch_member WHERE batch_id=b.id);
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.dispatch_receipt WHERE batch_id=b.id);
  ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=slots,p_case||' inserted a quota slot';
END $$;

DO $$
DECLARE
  mode text; namespace text; grantee text; test_case text;
  actor uuid; tenant uuid; integration uuid; shop uuid; authority uuid; exchange uuid;
  product uuid; other_product uuid; mapping uuid; other_mapping uuid; parent_sid uuid; sid uuid; other_sid uuid;
  seller constant text:=' Écran "XL" 新 '; i public.marketplace_integrations;
  t timestamptz; n numeric; observed bigint; permit uuid; attempt uuid; role_function regprocedure;
  baseline jumia_stock_private.batch; b jumia_stock_private.batch; candidate uuid; peer uuid;
  scope jsonb; opened jsonb; lookup jsonb; issued jsonb; r jsonb; decisions jsonb;
  bundle boolean:=coalesce(current_setting('test.automatic_stock_commit',true)='on',false);
  envelope bytea:=sha256('synthetic fixture envelope'::bytea); binding bytea:=sha256('synthetic fixture binding'::bytea);
BEGIN
  role_function:=to_regprocedure('jumia_stock_private.commit_automatic_stock_attempt(uuid,uuid,uuid,uuid,uuid,numeric,numeric,text)');
  ASSERT role_function IS NOT NULL,'automatic dispatch must have its own guarded admission';
  ASSERT (SELECT NOT prosecdef FROM pg_proc WHERE oid=role_function),'automatic admission must not elevate its caller';
  FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver',
    'jumia_credential_loader','jumia_order_scheduler','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(grantee,role_function,'EXECUTE');
  END LOOP;
  ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid=role_function AND a.grantee<>p.proowner AND a.privilege_type='EXECUTE');
  TRUNCATE jumia_quota_private.slots;
  FOREACH mode IN ARRAY ARRAY['self_authorization','oauth'] LOOP
    BEGIN
      actor:=gen_random_uuid(); tenant:=gen_random_uuid(); integration:=gen_random_uuid(); shop:=gen_random_uuid();
      authority:=gen_random_uuid(); exchange:=gen_random_uuid(); product:=gen_random_uuid(); other_product:=gen_random_uuid();
      mapping:=gen_random_uuid(); other_mapping:=gen_random_uuid(); parent_sid:=gen_random_uuid(); sid:=gen_random_uuid();
      other_sid:=gen_random_uuid(); t:=clock_timestamp(); namespace:=CASE WHEN mode='oauth' THEN 'oauth' ELSE 'jumia-ng' END;
      INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
        VALUES(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',actor||'@example.test',t,t,'{}','{}');
      PERFORM set_config('app.audit_actor_user_id',actor::text,true);
      INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
        VALUES(tenant,actor,actor||'@example.test','Synthetic automatic stock',actor::text,'pro','[]');
      INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity)
        VALUES(product,tenant,'Main target',100,9,9),(other_product,tenant,'Other target',100,6,6);
      IF mode='self_authorization' THEN
        INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
          VALUES(authority,tenant,encode(sha256(authority::text::bytea),'hex'),repeat('s',64),t+interval '1 hour',1);
      END IF;
      INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,connection_method,marketplace_key,country_code,
        is_active,jumia_authorization_id,sync_config)
        VALUES(integration,tenant,'jumia',shop::text,mode,namespace,'NG',true,
          CASE WHEN mode='self_authorization' THEN authority END,'{"stock":true}') RETURNING * INTO i;
      IF mode='oauth' THEN
        INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
          sealed_sha256,verified_at,expires_at,token_expires_at)
          VALUES(exchange,authority,tenant,'staging',binding,1,sha256(envelope),t,t+interval '20 seconds',t+interval '1 hour');
        INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(exchange,integration,shop);
        ASSERT jumia_oauth_private.enroll_family(exchange,tenant,'staging',binding,envelope)=authority;
      END IF;
      INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,jumia_sku,jumia_shop_id,marketplace_key,
        jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
        VALUES(mapping,tenant,product,'automatic fixture one',shop::text,namespace,seller,parent_sid::text,'synced',true,true),
          (other_mapping,tenant,other_product,'automatic fixture two',shop::text,namespace,'other',other_sid::text,'synced',true,true);

      candidate:=pg_temp.automatic_stock_preview(i,authority,ARRAY[mapping],ARRAY[sid],ARRAY[9]);
      ASSERT jumia_stock_private.read_stock_generation_state(candidate,authority)#>>'{members,0,reason}'='missing_applied';
      PERFORM pg_temp.automatic_stock_assert_denied(candidate,authority,'missing applied baseline');
      -- Seed actual governed applied history through the unchanged nonautomatic
      -- path. This fixture is not a bootstrap for automatic callers.
      SELECT * INTO STRICT baseline FROM jumia_stock_private.batch WHERE id=candidate;
      n:=floor(extract(epoch FROM clock_timestamp()));
      r:=jumia_stock_private.commit_source_stock_attempt(baseline.id,baseline.lease_id,baseline.proof_id,authority,
        gen_random_uuid(),n,n+15,pg_temp.automatic_stock_wire(baseline.id));
      ASSERT r->>'status'='provisional';
      PERFORM pg_temp.automatic_stock_settle(baseline.id,'applied');
      candidate:=pg_temp.automatic_stock_preview(i,authority,ARRAY[mapping],ARRAY[sid],ARRAY[9]);
      ASSERT jumia_stock_private.read_stock_generation_state(candidate,authority)#>>'{members,0,decision}'='in_sync';
      PERFORM pg_temp.automatic_stock_assert_denied(candidate,authority,'unchanged governed quantity');
      candidate:=pg_temp.automatic_stock_preview(i,authority,ARRAY[mapping],ARRAY[gen_random_uuid()],ARRAY[9]);
      ASSERT jumia_stock_private.read_stock_generation_state(candidate,authority)#>>'{members,0,reason}'='different_target';
      PERFORM pg_temp.automatic_stock_assert_denied(candidate,authority,'rebound target');

      -- A latest accepted but ungoverned dispatch must not use the older
      -- applied baseline. Roll back this independent legacy fixture.
      BEGIN
        candidate:=pg_temp.automatic_stock_preview(i,authority,ARRAY[mapping],ARRAY[sid],ARRAY[9]);
        SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE id=candidate;
        INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
          VALUES(b.id,mapping,seller,sid,9);
        attempt:=jumia_stock_private.claim_bound_attempt(b.id,b.lease_id,b.proof_id,gen_random_uuid(),n,n+15);
        ASSERT attempt IS NOT NULL;
        PERFORM pg_temp.automatic_stock_settle(b.id,'applied');
        UPDATE public.products SET stock=4,stock_quantity=4 WHERE id=product;
        candidate:=pg_temp.automatic_stock_preview(i,authority,ARRAY[mapping],ARRAY[sid],ARRAY[4]);
        ASSERT jumia_stock_private.read_stock_generation_state(candidate,authority)#>>'{members,0,reason}'='unverified_history';
        PERFORM pg_temp.automatic_stock_assert_denied(candidate,authority,'unverified history above applied baseline');
        RAISE SQLSTATE 'PT001';
      EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
      END;

      UPDATE public.products SET stock=4,stock_quantity=4 WHERE id=product;
      peer:=pg_temp.automatic_stock_preview(i,authority,ARRAY[mapping],ARRAY[sid],ARRAY[4],'synthetic competing peer');
      FOREACH test_case IN ARRAY ARRAY['batch','lease','proof','authority','wire','expired permit'] LOOP
        PERFORM pg_temp.automatic_stock_assert_denied(peer,authority,test_case);
      END LOOP;
      SET LOCAL synchronous_commit=off;
      PERFORM pg_temp.automatic_stock_assert_denied(peer,authority,'asynchronous commit');
      SET LOCAL synchronous_commit=on;
      BEGIN
        UPDATE public.products SET stock=8,stock_quantity=8 WHERE id=product;
        PERFORM pg_temp.automatic_stock_assert_denied(peer,authority,'drifted source');
        RAISE SQLSTATE 'PT001';
      EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
      END;
      IF NOT bundle THEN
        -- With *both* members independently pending, only the automatic
        -- singularity gate can reject this approved and otherwise valid frame.
        candidate:=pg_temp.automatic_stock_preview(i,authority,ARRAY[other_mapping],ARRAY[other_sid],ARRAY[6]);
        SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE id=candidate;
        ASSERT jumia_stock_private.commit_source_stock_attempt(b.id,b.lease_id,b.proof_id,authority,gen_random_uuid(),
          n,n+15,pg_temp.automatic_stock_wire(b.id)) IS NOT NULL;
        PERFORM pg_temp.automatic_stock_settle(b.id,'applied');
        UPDATE public.products SET stock=5,stock_quantity=5 WHERE id=other_product;
        candidate:=pg_temp.automatic_stock_preview(i,authority,ARRAY[mapping,other_mapping],ARRAY[sid,other_sid],ARRAY[4,5]);
        decisions:=jumia_stock_private.read_stock_generation_state(candidate,authority)->'members';
        ASSERT jsonb_array_length(decisions)=2 AND decisions->0->>'decision'='pending' AND decisions->1->>'decision'='pending';
        PERFORM pg_temp.automatic_stock_assert_denied(candidate,authority,'multiple pending members');
      END IF;

      -- Exercise a real 187000 issued target, including stock-specific source
      -- evidence and the native observation/lookup in each credential lane.
      scope:=jsonb_build_object('merchantId',tenant,'integrationId',integration,'shopId',shop,
        'connectionType',mode,'grantRevision','1','environment','staging')||CASE WHEN mode='oauth'
        THEN jsonb_build_object('familyId',authority)
        ELSE jsonb_build_object('authorizationId',authority,'marketplaceKey','jumia-ng','countryCode','NG') END;
      opened:=jumia_operational_private.open_observation(scope);
      ASSERT opened IS NOT NULL;
      observed:=jumia_operational_private.now_ms();
      ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',opened->'leaseId','scope',scope,
        'shopId',shop,'orderCountries','["NG"]'::jsonb,'stockMarketplace','{"marketplaceKey":"jumia-ng","countryCode":"NG"}'::jsonb,
        'observedAt',observed,'expiresAt',least((opened->>'expiresAt')::bigint,observed+9500)));
      lookup:=jumia_stock_private.open_stock_target_lookup((opened->>'leaseId')::uuid,scope,mapping);
      ASSERT lookup IS NOT NULL;
      issued:=jumia_stock_private.issue_stock_target_batch((lookup-'purpose')||jsonb_build_object(
        'kind','stock-target-read-correlation','productSetSid',parent_sid,'variationSid',sid,'observedAt',jumia_operational_private.now_ms()));
      ASSERT issued->>'status'='provisional';
      SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE id=(issued->>'batchId')::uuid;
      decisions:=jumia_stock_private.read_stock_generation_state(b.id,authority)->'members'->0;
      ASSERT decisions->>'reason'='quantity_differs' AND decisions->>'desiredStock'='4'
        AND decisions#>>'{lastVerifiedApplied,stock}'='9' AND decisions#>>'{lastVerifiedApplied,batchId}'=baseline.id::text;
      permit:=gen_random_uuid(); n:=floor(extract(epoch FROM clock_timestamp()));
      r:=jumia_stock_private.commit_automatic_stock_attempt(b.id,b.lease_id,b.proof_id,authority,permit,n,n+15,pg_temp.automatic_stock_wire(b.id));
      attempt:=(r->>'attemptId')::uuid;
      ASSERT r=jsonb_build_object('status','provisional','batchId',b.id,'leaseId',b.lease_id,'proofId',b.proof_id,
        'authorityId',authority,'permitId',permit,'wireSha256',pg_temp.automatic_stock_wire(b.id),'attemptId',attempt);
      ASSERT (SELECT state='unknown' AND attempt_id=attempt AND quota_jti=permit FROM jumia_stock_private.batch WHERE id=b.id);
      ASSERT (SELECT count(*)=1 AND bool_and(stock=4 AND mapping_id=mapping AND product_id=sid)
        FROM jumia_stock_private.batch_member WHERE batch_id=b.id);
      ASSERT (SELECT count(*)=1 AND bool_and(dispatch_generation IS NOT NULL AND attempt_id=attempt)
        FROM jumia_stock_private.dispatch_receipt WHERE batch_id=b.id);
      ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=CASE WHEN bundle THEN 2 ELSE 3 END;
      ASSERT EXISTS(SELECT FROM jumia_quota_private.slots WHERE jti=permit);
      ASSERT jumia_stock_private.commit_automatic_stock_attempt(b.id,b.lease_id,b.proof_id,authority,
        gen_random_uuid(),n,n+15,pg_temp.automatic_stock_wire(b.id)) IS NULL,'same batch retried an indeterminate attempt';
      PERFORM pg_temp.automatic_stock_assert_denied(peer,authority,'new competing source over unknown attempt');
      IF bundle THEN EXIT; END IF;

      PERFORM pg_temp.automatic_stock_settle(b.id,'failed');
      ASSERT jumia_stock_private.read_stock_generation_state(peer,authority)#>>'{members,0,reason}'='terminal_failed';
      PERFORM pg_temp.automatic_stock_assert_denied(peer,authority,'latest governed settlement failed');
      RAISE NOTICE 'automatic stock contracts passed for %',mode;
      RAISE SQLSTATE 'PT002';
    EXCEPTION WHEN SQLSTATE 'PT002' THEN NULL;
    END;
  END LOOP;
END $$;
SELECT coalesce(current_setting('test.automatic_stock_commit',true)='on',false) AS commit_fixture \gset
\if :commit_fixture
COMMIT;
\else
ROLLBACK;
\endif
