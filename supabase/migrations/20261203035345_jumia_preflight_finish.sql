CREATE FUNCTION public.finish_jumia_export_preflight(p_claim jsonb,p_transition jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  k uuid; target uuid; t timestamptz; r jumia_pf.reservation%ROWTYPE;
  action text:=p_transition->>'kind'; token text COLLATE "C";
  wait_seconds integer:=0; outcome text:='queued';
BEGIN
  IF NOT jumia_pf.allowed() OR action IS NULL THEN RETURN false; END IF;
  k:=(p_claim->>'batchId')::uuid;
  target:=(p_claim->>'itemId')::uuid;
  IF NOT jumia_pf.lock_scope(k,p_claim->>'environment',false) THEN RETURN false; END IF;
  IF jumia_pf.snapshot(target) IS DISTINCT FROM p_claim THEN RETURN false; END IF;
  SELECT * INTO r FROM jumia_pf.reservation WHERE item_id=target AND batch_id=k;
  IF NOT FOUND THEN RETURN false; END IF;
  t:=clock_timestamp();
  IF r.started IS NULL OR r.started<=t-interval '48 hours' OR NOT EXISTS (
    SELECT FROM public.jumia_product_export_batch_items WHERE id=target AND batch_id=k
      AND duplicate_check_status='checking' AND preflight_claim_token IS NOT NULL
      AND preflight_claim_deadline>t
  ) THEN RETURN false; END IF;

  IF action='continue' THEN
    token:=p_transition->>'nextCursor';
    IF token IS NULL OR p_transition<>jsonb_build_object('kind',action,'nextCursor',token)
      OR octet_length(token)>2048 OR btrim(token,
        U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')=''
      OR token=ANY(r.tokens) OR cardinality(r.tokens)>=31 THEN RETURN false; END IF;
    r.tokens:=array_append(r.tokens,token);
  ELSIF action IN ('defer','retry') THEN
    wait_seconds:=(p_transition->>'delaySeconds')::integer;
    IF wait_seconds IS NULL OR wait_seconds NOT BETWEEN 1 AND 86400
      OR p_transition<>jsonb_build_object('kind',action,'delaySeconds',wait_seconds) THEN RETURN false; END IF;
    IF action='retry' THEN r.failures:=r.failures+1; END IF;
    IF r.failures>=5 THEN outcome:='failed'; END IF;
  ELSIF p_transition<>jsonb_build_object('kind',action) THEN RETURN false;
  ELSIF action='reset' AND cardinality(r.tokens)>0 THEN
    r.resets:=r.resets+1;
    IF r.resets>2 THEN outcome:='failed';
    ELSE r.tokens:='{}'; r.binding:=gen_random_uuid(); END IF;
  ELSIF action='absent' THEN outcome:='not_found';
  ELSIF action='collision' THEN outcome:='found';
  ELSIF action='blocked' THEN outcome:='ambiguous';
  ELSE RETURN false;
  END IF;
  UPDATE jumia_pf.reservation SET tokens=r.tokens,binding=r.binding,
    failures=r.failures,resets=r.resets,due=t+make_interval(secs=>wait_seconds),
    completed=CASE WHEN outcome<>'queued' THEN t END WHERE item_id=target;
  UPDATE public.jumia_product_export_batch_items SET duplicate_check_status=outcome,
    preflight_claim_token=NULL,preflight_claim_deadline=NULL,updated_at=t WHERE id=target;
  UPDATE public.jumia_product_export_batches SET updated_at=t,
    status=CASE WHEN outcome IN ('found','failed','ambiguous') THEN 'preflight_blocked' ELSE status END
    WHERE id=k;
  RETURN true;
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.finish_jumia_export_preflight(jsonb,jsonb) FROM PUBLIC,anon,
  authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
GRANT EXECUTE ON FUNCTION public.finish_jumia_export_preflight(jsonb,jsonb) TO jumia_preflight_worker;
