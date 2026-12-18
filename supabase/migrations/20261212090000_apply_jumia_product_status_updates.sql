-- The optional retained feed has already been accepted when this runs. The
-- legacy path takes the same claim before sending, so neither can silently
-- overwrite the other. Keep ordinary mapping UPDATE privileges and RLS.
CREATE OR REPLACE FUNCTION public.apply_jumia_product_status_updates(
  p_merchant_id uuid,
  p_product_id uuid,
  p_shop_id text,
  p_marketplace_key text,
  p_is_active boolean,
  p_updated_at timestamptz,
  p_targets jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_token uuid := gen_random_uuid();
  v_count integer;
BEGIN
  IF jsonb_typeof(p_targets) IS DISTINCT FROM 'array'
     OR p_is_active IS NULL OR p_updated_at IS NULL THEN
    RAISE EXCEPTION 'Invalid Jumia status update' USING ERRCODE = '22023';
  END IF;

  -- An omitted baseline must never match an unstamped mapping.
  IF jsonb_array_length(p_targets) = 0 OR EXISTS (
    SELECT FROM jsonb_array_elements(p_targets) AS item(value)
    WHERE jsonb_typeof(value) <> 'object'
      OR NOT (value ?& ARRAY['expected_token', 'expected_active', 'expected_updated_at'])
      OR jsonb_typeof(value->'expected_token') NOT IN ('string', 'null')
      OR jsonb_typeof(value->'expected_active') NOT IN ('boolean', 'null')
      OR jsonb_typeof(value->'expected_updated_at') NOT IN ('string', 'null')
  ) THEN
    RAISE EXCEPTION 'Invalid Jumia status targets' USING ERRCODE = '22023';
  END IF;

  UPDATE public.jumia_product_mappings AS m
  SET is_active = p_is_active, updated_at = p_updated_at, update_token = v_token::text
  FROM jsonb_to_recordset(p_targets) AS t(
    id uuid, jumia_sku text, jumia_product_id text, expected_token text,
    expected_active boolean, expected_updated_at timestamptz
  )
  WHERE m.merchant_id = p_merchant_id AND m.product_id = p_product_id
    AND m.jumia_shop_id = p_shop_id AND m.marketplace_key = p_marketplace_key
    AND m.id = t.id AND m.jumia_sku = t.jumia_sku AND m.jumia_product_id = t.jumia_product_id
    AND m.update_token IS NOT DISTINCT FROM t.expected_token
    -- Detect unversioned status writers during the rollout as well.
    AND m.is_active IS NOT DISTINCT FROM t.expected_active
    AND m.updated_at IS NOT DISTINCT FROM t.expected_updated_at;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> jsonb_array_length(p_targets) THEN
    RAISE EXCEPTION 'Jumia status targets changed' USING ERRCODE = '40001';
  END IF;
  RETURN v_token;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_jumia_product_status_updates(
  uuid, uuid, text, text, boolean, timestamptz, jsonb
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.apply_jumia_product_status_updates(
  uuid, uuid, text, text, boolean, timestamptz, jsonb
) TO authenticated;
