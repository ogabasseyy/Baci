-- Align builder publication missing-items check with relaxed store launch gate.
-- KYC and bank/payment setup remain recommended payout tasks rather than launch blockers.
CREATE OR REPLACE FUNCTION builder_authorization.publication_missing_items(p_merchant uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  m record;
  items jsonb := '[]';
  active_count int;
  total_count int;
BEGIN
  SELECT slug, country, email, phone, support_email, support_phone
    INTO m
    FROM public.merchants
    WHERE id = p_merchant AND user_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND';
  END IF;

  SELECT count(*) FILTER (WHERE status = 'active'), count(*)
    INTO active_count, total_count
    FROM public.products
    WHERE merchant_id = p_merchant;

  IF nullif(btrim(m.slug), '') IS NULL THEN
    items := items || jsonb_build_array('Store URL');
  END IF;

  IF active_count = 0 THEN
    items := items || jsonb_build_array(
      CASE
        WHEN total_count > 0 THEN
          'At least one active product (you have ' || total_count || ' product(s) but none are active - go to Products and activate them)'
        ELSE
          'At least one active product'
      END
    );
  END IF;

  IF nullif(btrim(m.country), '') IS NULL THEN
    items := items || jsonb_build_array('Country/region setting');
  END IF;

  IF coalesce(
    nullif(btrim(m.email), ''),
    nullif(btrim(m.phone), ''),
    nullif(btrim(m.support_email), ''),
    nullif(btrim(m.support_phone), '')
  ) IS NULL THEN
    items := items || jsonb_build_array('Contact information (email or phone)');
  END IF;

  RETURN items;
END $$;

REVOKE ALL ON FUNCTION builder_authorization.publication_missing_items(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION builder_authorization.publication_missing_items(uuid) TO authenticated;
