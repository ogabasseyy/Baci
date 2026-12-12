-- Part of the outer rollback-only finish fixture.
DO $dirty_effect$
DECLARE mode text; inputs jsonb; ref jsonb; l jumia_order_private.lease;
  canonical uuid; cache uuid; member_id text; before_state jsonb;
  upper_at constant timestamptz:='2004-01-01T12:40:00Z';
BEGIN
  FOREACH mode IN ARRAY ARRAY['cache','canonical','items','country','family','verification','plan'] LOOP
    BEGIN
    inputs:=pg_temp.native_oauth_effect_seed(10000,1);
    ref:=pg_temp.native_finish_import(inputs->0);
    PERFORM pg_temp.native_finish_delivery(ref);
    SELECT v.* INTO STRICT l FROM jumia_order_private.lease v WHERE v.id=(ref->>'leaseId')::uuid;
    canonical:=(ref->>'canonicalId')::uuid;
    member_id:=ref->>'orderId';
    SELECT e.cache_id INTO STRICT cache FROM jumia_order_private.native_oauth_order_effect e
      WHERE e.lease_id=l.id AND e.order_id=member_id;
    CASE mode
      WHEN 'cache' THEN UPDATE public.jumia_orders SET status=status WHERE id=cache;
      WHEN 'canonical' THEN UPDATE public.orders SET customer_name=customer_name WHERE id=canonical;
      WHEN 'items' THEN UPDATE public.order_items SET name=name WHERE order_id=canonical;
      WHEN 'country' THEN UPDATE jumia_order_private.work_member SET country_code='KE'
        WHERE window_id=l.work_window_id AND order_id=member_id;
      WHEN 'family' THEN UPDATE jumia_oauth_private.family SET revision=revision WHERE id=l.oauth_family_id;
      WHEN 'verification' THEN UPDATE jumia_order_private.work_window SET verified_lease_id=NULL WHERE id=l.work_window_id;
      WHEN 'plan' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=l.merchant_id;
    END CASE;
    SELECT to_jsonb(w) INTO STRICT before_state FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id;
    ASSERT jumia_order_private.finish_native_oauth_order_window(l.id,upper_at) IS FALSE,'finish accepted dirty '||mode;
    ASSERT (SELECT to_jsonb(w)=before_state FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id);
    ASSERT (SELECT v=l FROM jumia_order_private.lease v WHERE v.id=l.id);
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id
      AND c.completed_cursor IS NULL AND c.completed_lease_id IS NULL);
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_terminal WHERE lease_id=l.id);
    RAISE SQLSTATE 'P2050';
    EXCEPTION WHEN SQLSTATE 'P2050' THEN NULL;
    END;
  END LOOP;
END $dirty_effect$;

DO $not_authoritative$
DECLARE empty_id uuid; bad_id uuid; l jumia_order_private.lease;
  upper_at constant timestamptz:='2004-01-01T12:40:00Z'; previous_finish timestamptz;
BEGIN
  empty_id:=pg_temp.native_finish_empty();
  PERFORM set_config('synchronous_commit','off',true);
  ASSERT jumia_order_private.finish_native_oauth_order_window(empty_id,upper_at) IS FALSE;
  PERFORM set_config('synchronous_commit','on',true);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_terminal WHERE lease_id=empty_id);
  ASSERT jumia_order_private.finish_native_oauth_order_window(empty_id,upper_at) IS TRUE;
  SELECT w.finished_at INTO STRICT previous_finish FROM jumia_order_private.work_window w WHERE w.active_lease_id=empty_id;
  UPDATE jumia_order_private.work_window SET finished_at=previous_finish+interval '1 millisecond' WHERE active_lease_id=empty_id;
  PERFORM pg_sleep_until(previous_finish+interval '2 milliseconds');
  ASSERT jumia_order_private.finish_native_oauth_order_window(empty_id,upper_at) IS FALSE,'altered terminal tuple acknowledged';

  -- Mimic unsupported legacy/owner terminal shape without a finish receipt:
  -- matching native cursor and the right flags alone must not mint an ACK.
  bad_id:=pg_temp.native_finish_empty();
  SELECT v.* INTO STRICT l FROM jumia_order_private.lease v WHERE v.id=bad_id;
  UPDATE jumia_order_private.native_checkpoint SET completed_cursor=upper_at,completed_lease_id=bad_id
    WHERE integration_id=l.integration_id;
  UPDATE jumia_order_private.lease SET state='finished' WHERE id=bad_id;
  UPDATE jumia_order_private.work_window SET finished_at=clock_timestamp() WHERE id=l.work_window_id;
  ASSERT jumia_order_private.finish_native_oauth_order_window(bad_id,upper_at) IS FALSE,'uncertified terminal acknowledged';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_terminal WHERE lease_id=bad_id);
END $not_authoritative$;

CREATE TEMP SEQUENCE oauth_finish_rollback_entries;
CREATE FUNCTION pg_temp.reject_oauth_finish_after_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mode text:=current_setting('fixture.oauth_finish_deny',true); l jumia_order_private.lease;
  plan_deadline timestamptz;
BEGIN
  IF mode IS NULL OR mode='off' THEN RETURN NEW; END IF;
  SELECT v.* INTO STRICT l FROM jumia_order_private.lease v WHERE v.id=NEW.lease_id;
  ASSERT l.state='finished';
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.completed_lease_id=l.id
    AND c.completed_cursor=l.upper_cursor);
  ASSERT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id AND w.finished_at IS NOT NULL);
  PERFORM nextval('pg_temp.oauth_finish_rollback_entries');
  CASE mode
    WHEN 'source' THEN UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=l.integration_id;
    WHEN 'proof' THEN PERFORM pg_sleep_until(l.expires_at+interval '5 milliseconds');
    WHEN 'plan' THEN
      SELECT m.plan_expires_at INTO STRICT plan_deadline FROM public.merchants m WHERE m.id=l.merchant_id;
      ASSERT private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp());
      PERFORM pg_sleep_until(plan_deadline+interval '5 milliseconds');
      ASSERT NOT private.merchant_has_marketplace_sync_v1(l.merchant_id,clock_timestamp())
        AND clock_timestamp()<l.expires_at;
    WHEN 'members' THEN
      INSERT INTO jumia_order_private.work_member(window_id,order_id,updated_at_text,listing_fingerprint,total_items,country_code)
        VALUES(l.work_window_id,'synthetic surprise','2004-01-01T12:36:00Z','v1:sha256:'||repeat('b',64),1,'NG');
    WHEN 'relaxed_commit' THEN PERFORM set_config('synchronous_commit','off',true);
  END CASE;
  RETURN NEW;
END $$;
CREATE TRIGGER test_oauth_finish_reject_after_write AFTER INSERT ON jumia_order_private.native_oauth_order_terminal
  FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_oauth_finish_after_write();

DO $rollback$
DECLARE mode text; lease_id uuid; l jumia_order_private.lease; window_before jsonb; checkpoint_before jsonb; n integer:=0;
  upper_at constant timestamptz:='2004-01-01T12:40:00Z';
BEGIN
  FOREACH mode IN ARRAY ARRAY['source','members','proof','plan','relaxed_commit'] LOOP
    lease_id:=pg_temp.native_finish_empty(CASE WHEN mode='proof' THEN 1000 ELSE 10000 END);
    SELECT v.* INTO STRICT l FROM jumia_order_private.lease v WHERE v.id=lease_id;
    IF mode='plan' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()+interval '1 second' WHERE id=l.merchant_id; END IF;
    SELECT to_jsonb(w) INTO STRICT window_before FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id;
    SELECT to_jsonb(c) INTO STRICT checkpoint_before FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id;
    n:=n+1;
    PERFORM set_config('fixture.oauth_finish_deny',mode,true);
    ASSERT jumia_order_private.finish_native_oauth_order_window(lease_id,upper_at) IS FALSE,'provisional finish escaped '||mode;
    PERFORM set_config('fixture.oauth_finish_deny','off',true);
    ASSERT (SELECT is_called AND last_value=n FROM pg_temp.oauth_finish_rollback_entries),'fixture did not reach terminal writes: '||mode;
    ASSERT (SELECT v=l FROM jumia_order_private.lease v WHERE v.id=lease_id),'lease was stranded';
    ASSERT (SELECT to_jsonb(w)=window_before FROM jumia_order_private.work_window w WHERE w.id=l.work_window_id),'window was stranded';
    ASSERT (SELECT to_jsonb(c)=checkpoint_before FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=l.integration_id);
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_terminal WHERE native_oauth_order_terminal.lease_id=l.id);
    ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=l.work_window_id);
    IF mode='plan' THEN
      UPDATE public.merchants SET plan_expires_at=NULL WHERE id=l.merchant_id;
      ASSERT jumia_order_private.finish_native_oauth_order_window(lease_id,upper_at) IS TRUE,'rolled back plan lapse burned work';
    END IF;
  END LOOP;
END $rollback$;
