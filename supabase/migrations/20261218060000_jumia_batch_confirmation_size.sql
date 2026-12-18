BEGIN;

-- Match the atomic creator's jsonb::text byte limit before returning review
-- evidence, without re-evaluating previously accepted exact-key retries.
CREATE OR REPLACE FUNCTION public.handoff_jumia_export_batch_v1(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET timezone = 'UTC'
SET lock_timeout = '500ms' AS $$
DECLARE
  actor uuid := (SELECT auth.uid());
  merchant uuid;
  integration uuid;
  selection_id uuid;
  category uuid;
  jumia_category text;
  key text;
  digest text;
  expected jsonb;
  proof jsonb;
  confirmation_intent jsonb;
  batch public.jumia_product_export_batches%ROWTYPE;
  accepted record;
BEGIN
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR octet_length(p_request::text) > 4096
    OR (p_request - ARRAY['merchantId','integrationId','selectionId','sourceCategoryId',
      'jumiaCategoryCode','digest','idempotencyKey']) <> '{}'::jsonb
    OR COALESCE(p_request->>'jumiaCategoryCode','') !~ '^[1-9][0-9]{0,14}$'
  THEN RAISE invalid_parameter_value; END IF;
  BEGIN
    merchant := (p_request->>'merchantId')::uuid;
    integration := (p_request->>'integrationId')::uuid;
    selection_id := (p_request->>'selectionId')::uuid;
    category := (p_request->>'sourceCategoryId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RAISE invalid_parameter_value;
  END;
  IF merchant IS NULL OR integration IS NULL OR selection_id IS NULL OR category IS NULL THEN
    RAISE invalid_parameter_value;
  END IF;
  IF NOT (EXISTS (SELECT FROM public.merchants m WHERE m.id = merchant AND m.user_id = actor)
    OR public.check_staff_permission(actor, merchant, 'integrations', 'manage') IS TRUE)
  THEN RAISE insufficient_privilege; END IF;

  jumia_category := p_request->>'jumiaCategoryCode';
  key := p_request->>'idempotencyKey';
  digest := p_request->>'digest';
  IF p_request ? 'idempotencyKey' OR p_request ? 'digest' THEN
    IF jsonb_typeof(p_request->'idempotencyKey') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_request->'digest') IS DISTINCT FROM 'string'
      OR char_length(key) NOT BETWEEN 8 AND 200 OR btrim(key) <> key OR key ~ '[[:cntrl:]]'
      OR digest !~ '^jumia-exact-batch-v1:[0-9a-f]{64}$'
    THEN RAISE invalid_parameter_value; END IF;
    expected := jsonb_build_object('selectionId', selection_id, 'integrationId', integration,
      'sourceCategoryId', category, 'jumiaCategoryCode', jumia_category, 'digest', digest);

    -- Share the R2 key lock. Legacy keys cannot turn into verified keys; only
    -- the exact original confirmation can replay, even after a retarget,
    -- expiry, plan downgrade or source mutation.
    PERFORM pg_advisory_xact_lock(hashtextextended(merchant::text || ':' || key, 0));
    SELECT b.* INTO batch FROM public.jumia_product_export_batches b
      WHERE b.merchant_id = merchant AND b.idempotency_key = key;
    IF FOUND THEN
      IF NOT EXISTS (SELECT FROM private.jumia_verified_batch_handoffs_v1 h
        WHERE h.batch_id = batch.id AND h.shop_id COLLATE "C" = batch.jumia_shop_id COLLATE "C"
          AND h.confirmation = expected)
      THEN RAISE unique_violation USING MESSAGE = 'Jumia idempotency key conflicts with an existing request'; END IF;
      RETURN jsonb_build_object('batch_id', batch.id, 'status', batch.status,
        'total_items', batch.total_items, 'replayed', true);
    END IF;
  END IF;

  IF private.merchant_has_marketplace_sync_v1(merchant, clock_timestamp()) IS NOT TRUE
  THEN RAISE insufficient_privilege USING MESSAGE = 'Marketplace sync entitlement required'; END IF;

  IF key IS NOT NULL THEN
    PERFORM FROM public.marketplace_integrations i WHERE i.id = integration
      AND i.merchant_id = merchant FOR UPDATE NOWAIT;
    PERFORM FROM public.jumia_product_export_selections s WHERE s.id = selection_id
      AND s.merchant_id = merchant FOR UPDATE NOWAIT;
  END IF;
  proof := private.resolve_jumia_exact_batch_v1(merchant, integration, selection_id, category, jumia_category);
  IF proof IS NULL THEN RAISE invalid_parameter_value; END IF;
  -- Preview uses the same deterministic key as pending-batch-confirmation.ts.
  -- Other callers may supply a different key: measure that exact value on write.
  confirmation_intent := (proof->'intent') || jsonb_build_object(
    'idempotencyKey', coalesce(key, 'r7-confirmed:' || (proof->>'digest'))
  );
  IF octet_length(confirmation_intent::text) > 2097152 THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Jumia export intent exceeds bounded request limits';
  END IF;
  IF key IS NULL THEN RETURN proof; END IF;
  IF (proof->>'digest') COLLATE "C" IS DISTINCT FROM digest COLLATE "C" THEN
    RAISE invalid_parameter_value;
  END IF;

  -- Old atomic create locks the source rows and checks current versions and
  -- expiry again. Any race between the proof and these locks rolls back.
  SELECT * INTO STRICT accepted FROM private.create_jumia_product_export_batch_intent(
    confirmation_intent
  );
  IF accepted.replayed OR accepted.status <> 'preflight'
    OR accepted.total_items <> (proof->>'selectionItemCount')::integer
  THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id, shop_id, confirmation)
  SELECT b.id, b.jumia_shop_id, expected FROM public.jumia_product_export_batches b
  WHERE b.id = accepted.batch_id AND b.merchant_id = merchant AND b.jumia_shop_id COLLATE "C" = (proof->>'shopId') COLLATE "C";
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
  RETURN jsonb_build_object('batch_id', accepted.batch_id, 'status', accepted.status,
    'total_items', accepted.total_items, 'replayed', false);
END $$;
REVOKE ALL ON FUNCTION public.handoff_jumia_export_batch_v1(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.handoff_jumia_export_batch_v1(jsonb) TO authenticated;

COMMIT;
