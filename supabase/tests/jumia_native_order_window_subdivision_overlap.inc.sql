DO $overlap$
DECLARE
  scope jsonb; i uuid; scenario text; ord text;
  floor_at timestamptz:=date_trunc('second',clock_timestamp())-interval '1 hour';
  first_upper timestamptz:=floor_at+interval '20 minutes'; upper_at timestamptz:=floor_at+interval '40 minutes';
  history uuid; latest uuid; carried_upper timestamptz; midpoint timestamptz;
  current_lease uuid; successor uuid; canonical uuid; attempt uuid; proof uuid; stamp jsonb;
  claims jsonb; issued numeric; overlap jumia_order_private.work_overlap;
BEGIN
  FOREACH scenario IN ARRAY ARRAY['direct','carried','stale_cache','orphan_attempt'] LOOP
    scope:=pg_temp.subdivision_scope();
    i:=(scope->>'integrationId')::uuid;
    ord:=i::text||'-test-1';
    ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.subdivision_observe(scope),floor_at);
    history:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),first_upper);
    ASSERT pg_temp.subdivision_attest(scope,history,first_upper,1)->>'status'='ready';
    canonical:=pg_temp.subdivision_import(i,history,first_upper,true);
    ASSERT canonical IS NOT NULL, 'fixture did not import and cache the historical member';
    PERFORM set_config('request.method','POST',true);
    issued:=floor(extract(epoch FROM clock_timestamp()));
    claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',history,'environment','staging',
      'order_id',ord,'canonical_id',canonical,'iat',issued,'exp',issued+12);
    PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_claim"}')::text,true);
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    attempt:=(public.write_jumia_order_scheduler_notification(history,ord,canonical,NULL)->>'attemptId')::uuid;
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    ASSERT attempt IS NOT NULL, 'fixture did not obtain real storage claim';
    PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_confirm"}')::text,true);
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    ASSERT public.write_jumia_order_scheduler_notification(history,ord,canonical,attempt)='{"status":"delivered"}'::jsonb;
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    ASSERT jumia_order_private.finish_work_window(history,first_upper), 'fixture did not finish historical native window';
    latest:=history;
    carried_upper:=first_upper;
    midpoint:=floor_at+interval '30 minutes';
    IF scenario='carried' THEN
      carried_upper:=first_upper+interval '1 minute';
      midpoint:=floor_at+interval '30 minutes 30 seconds';
      latest:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),carried_upper);
      ASSERT pg_temp.subdivision_attest(scope,latest,first_upper,1)->>'status'='ready';
      ASSERT pg_temp.subdivision_import(i,latest,first_upper,true)=canonical, 'fixture did not carry the historical native member';
      ASSERT EXISTS(SELECT FROM jumia_order_private.work_overlap WHERE window_id=latest AND delivery_attempt_id=attempt);
      ASSERT jumia_order_private.finish_work_window(latest,carried_upper), 'fixture did not finish carried native window';
    END IF;
    current_lease:=jumia_order_private.open_native_order_window(i,pg_temp.subdivision_observe(scope),upper_at);
    ASSERT pg_temp.subdivision_attest(scope,current_lease,first_upper,40)->>'status'='ready';
    SELECT o.* INTO overlap FROM jumia_order_private.lease l
      CROSS JOIN LATERAL jumia_order_private.find_work_overlap(l,ord) o WHERE l.id=current_lease;
    ASSERT overlap.predecessor_window_id=latest AND overlap.delivery_attempt_id=attempt, 'fixture lacks exact 186000 overlap proof';
    proof:=pg_temp.subdivision_observe(scope);
    ASSERT jumia_order_private.record_native_order_read_pressure(current_lease) IS TRUE,
      'untouched next window was held by its proven delivered historical overlap';
    SELECT to_jsonb(n)||jsonb_build_object('physical',concat(n.xmin,n.ctid)) INTO stamp
      FROM jumia_order_private.notification_receipt n WHERE attempt_id=attempt;
    IF scenario='stale_cache' THEN
      BEGIN
        UPDATE public.jumia_orders SET notification_sent=notification_sent WHERE id=overlap.cache_id;
        ASSERT jumia_order_private.record_native_order_read_pressure(current_lease) IS FALSE,
          'stale historical cache tuple did not hold';
        ASSERT jumia_order_private.contract_native_order_window(current_lease,current_lease,proof) IS NULL,
          'historical proof changed after pressure and nevertheless authorized contraction';
        RAISE SQLSTATE 'P9811';
      EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
      END;
    ELSIF scenario='orphan_attempt' THEN
      UPDATE jumia_order_private.notification_receipt SET attempt_lease_id=gen_random_uuid() WHERE attempt_id=attempt;
      ASSERT (SELECT (jumia_order_private.find_work_overlap(l,ord)).delivery_attempt_id=attempt
        FROM jumia_order_private.lease l WHERE id=current_lease), 'fixture did not keep 186000 match while orphaning the attempt';
      ASSERT jumia_order_private.record_native_order_read_pressure(current_lease) IS FALSE, 'orphaned delivered attempt admitted pressure';
      ASSERT jumia_order_private.contract_native_order_window(current_lease,current_lease,proof) IS NULL, 'orphaned delivered attempt contracted';
    ELSE
      successor:=jumia_order_private.contract_native_order_window(current_lease,current_lease,proof);
      ASSERT successor IS NOT NULL, 'untouched next window could not contract with proven historical overlap';
      ASSERT (SELECT l.prior_cursor=carried_upper AND w.lower_cursor=carried_upper-interval '10 minutes' AND l.upper_cursor=midpoint
        FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id=successor);
      ASSERT (SELECT to_jsonb(n)||jsonb_build_object('physical',concat(n.xmin,n.ctid))=stamp
        FROM jumia_order_private.notification_receipt n WHERE attempt_id=attempt), 'subdivision rewrote the prior delivery receipt';
    END IF;
    ASSERT (SELECT completed_cursor=carried_upper AND completed_lease_id=latest
      FROM jumia_order_private.native_checkpoint WHERE integration_id=i), 'historical receipt altered the checkpoint';
  END LOOP;
END $overlap$;
