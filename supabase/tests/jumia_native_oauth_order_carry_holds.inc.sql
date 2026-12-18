-- Included only inside the disposable rollback-only fixture.
DO $dirty_physical$
DECLARE mode text; seed jsonb; input jsonb; current_id uuid; origin uuid; ext text; e jumia_order_private.native_oauth_order_effect;
  existing_leases uuid[]; foreign_lease jumia_order_private.lease;
BEGIN
  FOREACH mode IN ARRAY ARRAY['canonical','cache','items','import','member','terminal','country','foreign'] LOOP
    BEGIN
      seed:=pg_temp.native_carry_seed(p_country=>CASE WHEN mode='country' THEN 'KE' ELSE 'NG' END);
      input:=seed->'input'; current_id:=(input->>'leaseId')::uuid; origin:=(seed->>'originLease')::uuid; ext:=input->>'orderId';
      SELECT x.* INTO STRICT e FROM jumia_order_private.native_oauth_order_effect x WHERE x.lease_id=origin AND x.order_id=ext;
      CASE mode
        WHEN 'canonical' THEN UPDATE public.orders SET customer_name=customer_name WHERE id=e.canonical_id;
        WHEN 'cache' THEN UPDATE public.jumia_orders SET status=status WHERE id=e.cache_id;
        WHEN 'items' THEN UPDATE public.order_items SET name=name WHERE order_id=e.canonical_id;
        WHEN 'import' THEN UPDATE jumia_order_private.work_import SET recorded_xid=recorded_xid
          WHERE window_id=e.window_id AND order_id=ext;
        WHEN 'member' THEN UPDATE jumia_order_private.work_member SET total_items=total_items WHERE window_id=e.window_id AND order_id=ext;
        WHEN 'terminal' THEN UPDATE jumia_order_private.work_window SET finished_at=finished_at+interval '1 millisecond' WHERE id=e.window_id;
        WHEN 'foreign' THEN
          -- 209000 correctly holds ordinary foreign attestation of an
          -- already-cached external ID. Start with a genuine empty foreign
          -- terminal, then seed only this adversarial manifest through the
          -- baseline attester to reach and test both independent 208 guards.
          SELECT array_agg(l.id) INTO existing_leases FROM jumia_order_private.lease l;
          ASSERT pg_temp.native_oauth_effect_seed(10000,0)='[]'::jsonb;
          SELECT l.* INTO STRICT foreign_lease FROM jumia_order_private.lease l WHERE NOT l.id=ANY(existing_leases);
          ASSERT foreign_lease.merchant_id<>e.merchant_id AND foreign_lease.integration_id<>e.integration_id;
          ASSERT jumia_order_private.finish_native_oauth_order_window(foreign_lease.id,foreign_lease.upper_cursor);
          current_id:=pg_temp.native_carry_next(foreign_lease.id,'2004-01-01T12:45:00Z',jsonb_build_array(jsonb_build_object(
            'orderId',ext,'updatedAt',input#>'{projection,updated_at}','listingFingerprint',input->'listingFingerprint',
            'totalItems',input#>'{projection,expected_item_count}','countryCode',e.country_code)),p_adversarial_setup=>true);
          input:=jsonb_set(input,'{leaseId}',to_jsonb(current_id));
        WHEN 'country' THEN NULL;
      END CASE;
      IF mode IN ('canonical','cache','items','import','member') THEN
        ASSERT jumia_order_private.native_oauth_order_carry_candidate(current_id,ext),
          'candidate unexpectedly certified mutable historical physical data before the fresh sample';
      ELSE
        ASSERT NOT jumia_order_private.native_oauth_order_carry_candidate(current_id,ext),'wrong ancestry nominated: '||mode;
      END IF;
      ASSERT pg_temp.native_carry_record(input) IS FALSE,'dirty lineage was carried: '||mode;
      ASSERT NOT jumia_order_private.lock_native_oauth_order_carried_completion(current_id,ext);
      ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=current_id);
      RAISE SQLSTATE 'P2080';
    EXCEPTION WHEN SQLSTATE 'P2080' THEN NULL;
    END;
  END LOOP;
END $dirty_physical$;

DO $bounded$
DECLARE seed jsonb; input jsonb; current_id uuid; ext text; n integer;
BEGIN
  FOREACH n IN ARRAY ARRAY[31,32] LOOP
    BEGIN
      seed:=pg_temp.native_carry_seed(p_extra_empty=>n);
      input:=seed->'input'; current_id:=(input->>'leaseId')::uuid; ext:=input->>'orderId';
      ASSERT jumia_order_private.native_oauth_order_carry_candidate(current_id,ext)=(n=31);
      ASSERT pg_temp.native_carry_record(input)=(n=31),'ancestry depth is not capped at 32 terminals';
      RAISE SQLSTATE 'P2080';
    EXCEPTION WHEN SQLSTATE 'P2080' THEN NULL;
    END;
  END LOOP;
END $bounded$;

DO $unknown_delivery$
DECLARE input jsonb; prepared jsonb; lease_id uuid; canonical uuid; attempt uuid; new_id uuid; ext text;
  l jumia_order_private.lease; w jumia_order_private.work_window; c jumia_order_private.native_checkpoint;
  used jumia_order_private.native_observation_use; prefix timestamptz:='2004-01-01T12:40:00Z';
BEGIN
  input:=pg_temp.native_oauth_effect_seed(10000,1)->0;
  lease_id:=(input->>'leaseId')::uuid; ext:=input->>'orderId';
  prepared:=jumia_order_private.import_native_oauth_order_member_with_cache(lease_id,ext,input->>'listingFingerprint',
    input->'projection',input->'items',input->'cacheFrame',input->'effectScope');
  canonical:=(prepared->>'canonicalId')::uuid;
  attempt:=(jumia_order_private.claim_native_oauth_order_notification(lease_id,ext,canonical)->>'attemptId')::uuid;
  ASSERT attempt IS NOT NULL AND NOT jumia_order_private.finish_native_oauth_order_window(lease_id,prefix);
  -- Deliberately simulate an unsupported owner-corrupted certificate, to
  -- prove the ancestry verifier does not infer a delivery even if a terminal
  -- digest matches the old lease, checkpoint and member.
  UPDATE jumia_order_private.lease SET state='finished' WHERE id=lease_id RETURNING * INTO l;
  UPDATE jumia_order_private.work_window SET finished_at=clock_timestamp() WHERE id=l.work_window_id RETURNING * INTO w;
  UPDATE jumia_order_private.native_checkpoint SET completed_cursor=prefix,completed_lease_id=lease_id
    WHERE integration_id=l.integration_id RETURNING * INTO c;
  SELECT u.* INTO STRICT used FROM jumia_order_private.native_observation_use u WHERE u.lease_id=l.id;
  INSERT INTO jumia_order_private.native_oauth_order_terminal(lease_id,window_id,observation_id,evidence_sha256)
    VALUES(l.id,w.id,used.observation_id,sha256(convert_to(jsonb_build_array('jumia-native-oauth-order-terminal/v1',
      to_jsonb(l),to_jsonb(w),to_jsonb(c),to_jsonb(used),jumia_order_private.lock_native_oauth_finish_members(w.id))::text,'UTF8')));
  new_id:=pg_temp.native_carry_next(lease_id,'2004-01-01T12:45:00Z',jsonb_build_array(jsonb_build_object(
    'orderId',ext,'updatedAt',input#>'{projection,updated_at}','listingFingerprint',input->'listingFingerprint',
    'totalItems',input#>'{projection,expected_item_count}','countryCode','NG')),p_adversarial_setup=>true);
  ASSERT NOT jumia_order_private.native_oauth_order_carry_candidate(new_id,ext);
  ASSERT pg_temp.native_carry_record(jsonb_set(input,'{leaseId}',to_jsonb(new_id))) IS FALSE;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=new_id);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_notification_delivery d WHERE d.attempt_id=attempt);
  RAISE SQLSTATE 'P2080';
EXCEPTION WHEN SQLSTATE 'P2080' THEN NULL;
END $unknown_delivery$;

CREATE TEMP SEQUENCE oauth_carry_rollback_entries;
CREATE FUNCTION pg_temp.reject_carry_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mode text:=current_setting('fixture.oauth_carry_hold',true); l jumia_order_private.lease; plan_deadline timestamptz;
BEGIN
  IF mode IS NULL OR mode='off' THEN RETURN NEW; END IF;
  SELECT v.* INTO STRICT l FROM jumia_order_private.lease v WHERE v.id=NEW.lease_id;
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=l.id AND k.order_id=NEW.order_id);
  PERFORM nextval('pg_temp.oauth_carry_rollback_entries');
  CASE mode
    WHEN 'proof' THEN PERFORM pg_sleep_until(l.expires_at+interval '5 milliseconds');
    WHEN 'cache' THEN UPDATE public.jumia_orders SET status=status WHERE id=NEW.cache_id;
    WHEN 'plan' THEN
      SELECT m.plan_expires_at INTO STRICT plan_deadline FROM public.merchants m WHERE m.id=l.merchant_id;
      ASSERT private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp());
      PERFORM pg_sleep_until(plan_deadline+interval '5 milliseconds');
      ASSERT NOT private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp()) AND clock_timestamp()<l.expires_at;
  END CASE;
  RETURN NEW;
END $$;
CREATE TRIGGER test_oauth_carry_reject_after_write AFTER INSERT ON jumia_order_private.native_oauth_order_carry
  FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_carry_after_insert();

DO $postwrite$
DECLARE mode text; seed jsonb; input jsonb; l jumia_order_private.lease; tries integer:=0;
BEGIN
  FOREACH mode IN ARRAY ARRAY['proof','cache','plan'] LOOP
    BEGIN
      seed:=pg_temp.native_carry_seed(p_ttl=>CASE WHEN mode='proof' THEN 1000 ELSE 10000 END);
      input:=seed->'input';
      SELECT v.* INTO STRICT l FROM jumia_order_private.lease v WHERE v.id=(input->>'leaseId')::uuid;
      IF mode='plan' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()+interval '1 second' WHERE id=l.merchant_id; END IF;
      tries:=tries+1;
      PERFORM set_config('fixture.oauth_carry_hold',mode,true);
      ASSERT pg_temp.native_carry_record(input) IS FALSE,'provisional carrier escaped '||mode;
      ASSERT (SELECT is_called AND last_value=tries FROM pg_temp.oauth_carry_rollback_entries);
      ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_carry k WHERE k.lease_id=l.id);
      ASSERT (SELECT v=l FROM jumia_order_private.lease v WHERE v.id=l.id);
      RAISE SQLSTATE 'P2080';
    EXCEPTION WHEN SQLSTATE 'P2080' THEN NULL;
    END;
  END LOOP;
END $postwrite$;
