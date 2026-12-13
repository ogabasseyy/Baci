-- Synthetic provider responses only. Each caller supplies a genuine storage claim.
CREATE FUNCTION pg_temp.expo_pending(scope jsonb,permit jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE l jumia_order_private.lease; registration uuid:=gen_random_uuid(); frame jsonb;
  token text:='ExpoPushToken['||registration||']'; nonce uuid:=gen_random_uuid();
  ids jsonb:=jsonb_build_array(gen_random_uuid());
BEGIN
  SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=(scope->>'leaseId')::uuid;
  INSERT INTO public.push_tokens(id,merchant_id,token,app_type,is_active,platform)
    VALUES(registration,l.merchant_id,token,'admin',true,'ios');
  frame:=jsonb_build_object('claim',scope||jsonb_build_object('attemptId',permit->'attemptId',
    'expiresAt',permit->'expiresAt','environment',l.environment,'merchantId',l.merchant_id,
    'shopId',l.shop_id,'marketplaceKey',l.marketplace_key),'nonce',nonce,'payloadSha256',repeat('e',64),
    'recipients',jsonb_build_array(jsonb_build_object('id',registration,
      'tokenSha256',encode(sha256(convert_to(token,'UTF8')),'hex'))));
  ASSERT jumia_order_private.order_expo_terminal('bind',frame)->>'status'='bound';
  PERFORM jumia_order_private.order_expo_terminal('tickets',frame||jsonb_build_object('ticketIds',ids));
  RETURN scope||jsonb_build_object('nonce',nonce,'ticketIds',ids,'outcomes','["ok"]'::jsonb);
END $$;

CREATE FUNCTION pg_temp.assert_expo_receipts(scope jsonb,frame jsonb,proof jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE l jumia_order_private.lease; attempt uuid:=(frame#>>'{claim,attemptId}')::uuid;
  canonical uuid:=(scope->>'canonicalId')::uuid; ord text:=scope->>'jumiaOrderId';
  ids jsonb:='["expo-a",null]'; tickets jsonb:=frame||jsonb_build_object('ticketIds',ids);
  ack jsonb:=jsonb_build_object('status','pending','nonce',frame->'nonce');
  pending jsonb:=scope||ack||jsonb_build_object('ticketIds',ids,'expiresAt',frame#>'{claim,expiresAt}');
  confirm jsonb:=(pending-ARRAY['status','expiresAt'])||'{"outcomes":["ok","DeviceNotRegistered"]}';
  rejected jsonb:=confirm||'{"outcomes":["DeviceNotRegistered","DeviceNotRegistered"]}';
  invalid jsonb; actor text;
BEGIN
  SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=(scope->>'leaseId')::uuid;
  ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NULL;
  ASSERT jumia_order_private.order_expo_terminal('confirm',confirm) IS NULL,'receipt without tickets';
  FOREACH invalid IN ARRAY ARRAY[frame,frame||'{"ticketIds":[null,null]}',frame||'{"ticketIds":["expo-a"]}',
    frame||jsonb_build_object('ticketIds',jsonb_build_array(frame#>>'{recipients,0,id}',NULL)),
    frame||'{"ticketIds":["a","a"]}',frame||'{"ticketIds":["",null]}',frame||'{"ticketIds":[42,null]}',
    frame||'{"ticketIds":["a",null,"b"]}',tickets||jsonb_build_object('payloadSha256',repeat('b',64)),
    tickets||jsonb_build_object('nonce',gen_random_uuid()),
    jsonb_set(tickets,'{claim,attemptId}',to_jsonb(gen_random_uuid())),
    jsonb_set(tickets,'{recipients,0,tokenSha256}',to_jsonb(repeat('b',64)))] LOOP
    ASSERT jumia_order_private.order_expo_terminal('tickets',invalid) IS NULL,'invalid ticket evidence was accepted';
  END LOOP;
  SET LOCAL synchronous_commit=off;
  ASSERT jumia_order_private.order_expo_terminal('tickets',tickets) IS NULL;
  SET LOCAL synchronous_commit=on;
  ASSERT jumia_order_private.order_expo_terminal('tickets',tickets) IS NOT DISTINCT FROM ack,
    'accepted Expo tickets must be recoverable without marking delivery';
  ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NOT DISTINCT FROM pending;
  ASSERT jumia_order_private.order_expo_terminal('tickets',tickets||'{"ticketIds":["changed",null]}') IS NULL;
  BEGIN
    UPDATE public.push_tokens SET token='ExpoPushToken[rotated]' WHERE id=(frame#>>'{recipients,0,id}')::uuid;
    ASSERT FOUND;
    ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NULL,'token rotation exposed pending tickets';
    ASSERT jumia_order_private.order_expo_terminal('confirm',confirm) IS NULL,'receipt survived changed recipients';
    RAISE SQLSTATE 'P9213';
  EXCEPTION WHEN SQLSTATE 'P9213' THEN NULL;
  END;
  BEGIN
    UPDATE jumia_order_private.expo_notification_tickets SET ticket_ids='["changed",null]' WHERE attempt_id=attempt;
    ASSERT false,'ticket IDs were mutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT jumia_order_private.order_expo_terminal('read',scope) IS NULL,'ticket acceptance is not delivery';
  ASSERT jumia_order_private.order_expo_terminal('bind',frame) IS NULL,'lost ticket ACK must not allow another send';
  ASSERT jumia_order_private.order_expo_terminal('settle',proof) IS NULL,'accepted tickets cannot be rejected directly';
  IF l.oauth_family_id IS NOT NULL THEN
    ASSERT jumia_order_private.confirm_native_oauth_order_notification(l.id,ord,canonical,attempt) IS NULL;
    ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,ord,canonical) IS NULL;
    ASSERT NOT jumia_order_private.finish_native_oauth_order_window(l.id,l.upper_cursor);
  ELSE
    ASSERT NOT jumia_order_private.finish_work_window(l.id,l.upper_cursor);
  END IF;
  FOREACH invalid IN ARRAY ARRAY[scope||jsonb_build_object('leaseId',gen_random_uuid()),
    scope||jsonb_build_object('canonicalId',gen_random_uuid()),scope||'{"jumiaOrderId":"another"}',
    scope||'{"untrusted":true}'] LOOP
    ASSERT jumia_order_private.order_expo_terminal('pending',invalid) IS NULL,'crossed ticket read';
    ASSERT jumia_order_private.order_expo_terminal('confirm',confirm||invalid) IS NULL,'crossed receipt';
  END LOOP;
  FOREACH invalid IN ARRAY ARRAY[confirm-'ticketIds',confirm-'outcomes',confirm-'nonce',
    confirm||jsonb_build_object('nonce',gen_random_uuid()),confirm||'{"ticketIds":[null,"expo-a"]}',
    confirm||'{"ticketIds":["expo-b",null]}',confirm||'{"outcomes":["ok"]}',confirm||'{"outcomes":["ok","ok"]}',
    confirm||'{"outcomes":[null,"DeviceNotRegistered"]}',confirm||'{"outcomes":["error","DeviceNotRegistered"]}'] LOOP
    ASSERT jumia_order_private.order_expo_terminal('confirm',invalid) IS NULL,'inexact receipt closed the attempt';
  END LOOP;
  SET LOCAL synchronous_commit=off;
  ASSERT jumia_order_private.order_expo_terminal('confirm',confirm) IS NULL;
  SET LOCAL synchronous_commit=on;
  ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NOT DISTINCT FROM pending;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.expo_notification_receipts WHERE attempt_id=attempt);
  BEGIN
    ASSERT jumia_order_private.order_expo_terminal('confirm',rejected)
      IS NOT DISTINCT FROM (ack||'{"status":"no-reachable-devices"}');
    ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NULL;
    ASSERT jumia_order_private.order_expo_terminal('read',scope)
      IS NOT DISTINCT FROM (scope||'{"status":"no-reachable-devices"}');
    ASSERT jumia_order_private.order_expo_terminal('confirm',confirm) IS NULL;
    ASSERT (SELECT NOT notification_sent FROM public.jumia_orders WHERE baci_order_id=canonical);
    IF l.oauth_family_id IS NOT NULL THEN
      ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,ord,canonical);
      ASSERT jumia_order_private.finish_native_oauth_order_window(l.id,l.upper_cursor);
    ELSE
      ASSERT (SELECT delivered_at IS NULL FROM jumia_order_private.notification_receipt WHERE attempt_id=attempt);
      ASSERT jumia_order_private.finish_work_window(l.id,l.upper_cursor);
    END IF;
    RAISE SQLSTATE 'P9213';
  EXCEPTION WHEN SQLSTATE 'P9213' THEN NULL;
  END;
  ASSERT jumia_order_private.order_expo_terminal('confirm',confirm) IS NOT DISTINCT FROM (ack||'{"status":"delivered"}');
  ASSERT jumia_order_private.order_expo_terminal('read',scope) IS NULL,'positive delivery exposed a negative verdict';
  ASSERT jumia_order_private.order_expo_terminal('pending',scope) IS NULL;
  ASSERT jumia_order_private.order_expo_terminal('confirm',rejected) IS NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.expo_no_reachable_devices WHERE attempt_id=attempt);
  ASSERT (SELECT outcomes=confirm->'outcomes' FROM jumia_order_private.expo_notification_receipts WHERE attempt_id=attempt);
  BEGIN
    DELETE FROM jumia_order_private.expo_notification_receipts WHERE attempt_id=attempt;
    ASSERT false,'receipt evidence was removable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF l.oauth_family_id IS NOT NULL THEN
    ASSERT jumia_order_private.native_oauth_order_notification_delivered(l.id,ord,canonical);
    ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,ord,canonical)='{"status":"delivered"}';
    ASSERT jumia_order_private.finish_native_oauth_order_window(l.id,l.upper_cursor);
  ELSE
    ASSERT (SELECT delivered_at IS NOT NULL FROM jumia_order_private.notification_receipt WHERE attempt_id=attempt);
    ASSERT jumia_order_private.finish_work_window(l.id,l.upper_cursor);
  END IF;
  FOREACH actor IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_table_privilege(actor,'jumia_order_private.expo_notification_tickets','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_table_privilege(actor,'jumia_order_private.expo_notification_receipts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
    ASSERT NOT has_function_privilege(actor,'jumia_order_private.order_expo_receipts(text,jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(actor,'jumia_order_private.expo_partition_valid(jsonb,jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(actor,
      'jumia_order_private.lock_expo_positive_delivery(uuid,uuid,timestamptz,timestamptz)','EXECUTE');
  END LOOP;
END $$;
