-- Disposable Web harness only. This is not a runtime bootstrap.
CREATE FUNCTION pg_temp.apply_stock_lifecycle_baseline(f jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  b uuid:=(f#>>'{issued,batchId}')::uuid; p uuid:=(f#>>'{issued,proofId}')::uuid;
  l uuid:=(f->>'lease')::uuid; authority uuid:=(f->>'authority')::uuid;
  m uuid:=(f#>>'{selected,mappingId}')::uuid; seller text:=f#>>'{selected,sellerSku}';
  sid uuid:=(f->>'outboundSid')::uuid; scope jsonb:=f#>'{selected,scope}';
  n numeric:=floor(extract(epoch FROM clock_timestamp()));
  attempt uuid; receipt jsonb; feed uuid:=gen_random_uuid(); observed jsonb;
  recon uuid; wire text;
BEGIN
  wire:=encode(sha256(convert_to('{"products":[{"sellerSku":'||to_json(seller)::text||
    ',"id":'||to_json(sid::text)::text||',"stock":3}]}','UTF8')),'hex');
  receipt:=jumia_stock_private.commit_source_stock_attempt(b,l,p,authority,gen_random_uuid(),n,n+15,wire);
  ASSERT receipt->>'status'='provisional', 'synthetic prior admission must use the real governed writer';
  attempt:=(receipt->>'attemptId')::uuid;
  ASSERT jumia_stock_private.record_acceptance(b,l,attempt,feed);
  PERFORM pg_sleep_until((SELECT date_trunc('milliseconds',accepted_at)+interval '1 millisecond'
    FROM jumia_stock_private.batch WHERE id=b));
  observed:=pg_temp.seal_stock_lifecycle_observation(scope);
  recon:=jumia_stock_private.open_issued_feed_reconciliation(b,attempt,feed,m,seller,
    (observed->>'leaseId')::uuid,scope,NULL);
  ASSERT recon IS NOT NULL;
  ASSERT jumia_stock_private.settle_authorized_feed(b,recon,attempt,feed,jsonb_build_array(
    jsonb_build_object('mappingId',m,'sellerSku',seller,'productId',sid,'stock',3,'outcome','applied')));
END $$;

CREATE FUNCTION pg_temp.issue_next_stock_lifecycle_fixture(f jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  scope jsonb:=f#>'{selected,scope}'; m uuid:=(f#>>'{selected,mappingId}')::uuid;
  authority uuid:=(f->>'authority')::uuid; sid uuid:=(f->>'outboundSid')::uuid;
  parent_sid uuid; observed jsonb; lookup jsonb; issued jsonb; decision jsonb;
BEGIN
  UPDATE public.product_variants SET stock_quantity=5 WHERE id=(f->>'sourceVariant')::uuid;
  SELECT jumia_product_id::uuid INTO STRICT parent_sid FROM public.jumia_product_mappings WHERE id=m;
  observed:=pg_temp.seal_stock_lifecycle_observation(scope);
  lookup:=jumia_stock_private.open_stock_target_lookup((observed->>'leaseId')::uuid,scope,m);
  ASSERT lookup IS NOT NULL;
  issued:=jumia_stock_private.issue_stock_target_batch((lookup-'purpose')||jsonb_build_object(
    'kind','stock-target-read-correlation','productSetSid',parent_sid,'variationSid',sid,
    'observedAt',jumia_operational_private.now_ms()));
  ASSERT issued->>'status'='provisional';
  decision:=jumia_stock_private.read_stock_generation_state((issued->>'batchId')::uuid,authority)->'members'->0;
  ASSERT decision->>'decision'='pending' AND decision->>'reason'='quantity_differs'
    AND decision->>'desiredStock'='5' AND decision#>>'{lastVerifiedApplied,stock}'='3'
    AND decision#>>'{lastVerifiedApplied,batchId}'=f#>>'{issued,batchId}',
    'the new frame must differ from the prior governed applied generation';
  RETURN f||jsonb_build_object('observation',observed,'lease',issued->'leaseId','issued',
    jsonb_build_object('status','issued','batchId',issued->'batchId','proofId',issued->'proofId',
      'proofExpiresAt',issued->'proofExpiresAt'));
END $$;
