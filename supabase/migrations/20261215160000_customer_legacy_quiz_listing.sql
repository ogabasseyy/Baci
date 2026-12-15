-- The app-only contract and compliance evidence are not shopper-readable
-- columns. Mirror the v1 customer policy even when a shopper is also staff.
CREATE OR REPLACE FUNCTION public.list_customer_legacy_quiz_events(
  p_merchant_id uuid, p_offset bigint, p_limit integer
) RETURNS TABLE (
  id uuid, title text, status text, starts_at timestamptz, ends_at timestamptz,
  settings jsonb, compliance_ready boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  -- Match String.trim() in the server guard independently of DB locale.
  WITH whitespace(chars) AS (
    VALUES (U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  )
  SELECT e.id, e.title, e.status, e.starts_at, e.ends_at,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'prize_name', e.settings->'prize_name',
      'prize_product_id', e.settings->'prize_product_id',
      'prize_product_name', e.settings->'prize_product_name',
      'prize_product_image_url', e.settings->'prize_product_image_url',
      'prize_variant_id', e.settings->'prize_variant_id'
    )),
    -- Mirror getQuizComplianceEvidence without returning the evidence itself.
    (e.compliance_verified IS TRUE
      AND e.regulatory_basis IN ('free_skill_competition','state_permit','fccpc_registration')
      AND pg_catalog.btrim(e.regulatory_jurisdiction, whitespace.chars) <> ''
      AND pg_catalog.btrim(e.regulatory_evidence_ref, whitespace.chars) <> '') IS TRUE
  FROM public.quiz_events AS e CROSS JOIN whitespace
  WHERE e.merchant_id = p_merchant_id
    AND e.contract_version = 1 AND e.mode = 'live'
    AND e.status IN ('scheduled','active','completed')
    AND EXISTS (
      SELECT 1 FROM public.customers AS c
      WHERE c.merchant_id = e.merchant_id AND c.user_id = (SELECT auth.uid())
    )
    AND EXISTS (
      SELECT 1 FROM public.quiz_question_slots AS s
      WHERE s.event_id = e.id AND s.active
    )
  ORDER BY e.starts_at DESC, e.id ASC
  LIMIT greatest(0, least(coalesce(p_limit, 0), 51))
  OFFSET greatest(0, p_offset);
$$;
REVOKE ALL ON FUNCTION public.list_customer_legacy_quiz_events(uuid,bigint,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_customer_legacy_quiz_events(uuid,bigint,integer) TO authenticated;
