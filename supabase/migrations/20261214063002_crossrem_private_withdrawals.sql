-- This is the cutover for the new, not-yet-serving registry. Serialize with
-- catalog changes so a concurrent restoration cannot leave a stale marker.
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.products, public.product_variants, public.product_offers
  IN SHARE ROW EXCLUSIVE MODE;

DROP POLICY read_published_crossrem_withdrawals ON public.crossrem_catalog_withdrawals;
REVOKE ALL (merchant_id, fingerprint) ON public.crossrem_catalog_withdrawals
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.crossrem_catalog_withdrawals FROM PUBLIC, anon, authenticated;

-- The initial draft hashes cannot prove a condition or an archive transition.
-- Only the reviewed, still-archived Lenovo is seeded from historical data.
DELETE FROM public.crossrem_catalog_withdrawals;
INSERT INTO public.crossrem_catalog_withdrawals (merchant_id, fingerprint)
SELECT p.merchant_id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
  p.merchant_id::text || ':product-v2:' || p.id::text, 'UTF8')), 'hex')
FROM public.products p
JOIN public.crossrem_catalog_generations g ON g.merchant_id = p.merchant_id
JOIN public.product_variants v ON v.merchant_id = p.merchant_id AND v.product_id = p.id
WHERE p.merchant_id = '6b5cb8a4-5575-456c-b936-8cdfae30db74'
  AND p.id = '91c5141c-f533-4502-8f82-20a6514dc251' AND p.status = 'archived'
  AND v.id = 'a49c70f5-ba08-4ee5-8d22-008a105e31d1' AND v.condition = 'used';
UPDATE public.crossrem_catalog_generations SET revision = pg_catalog.gen_random_uuid();

-- A missing parent cannot identify a sellable item. Ignore malformed child
-- deletes without blocking the source write or manufacturing evidence.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['product_variants','product_offers'] LOOP
    EXECUTE format('DROP TRIGGER crossrem_catalog_withdrawal ON public.%I', relation);
    EXECUTE format(
      'CREATE TRIGGER crossrem_catalog_withdrawal AFTER INSERT OR UPDATE OF id, merchant_id, product_id, condition
       ON public.%I FOR EACH ROW WHEN (NEW.product_id IS NOT NULL)
       EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal(%L)',
      relation, CASE WHEN relation = 'product_variants' THEN 'variant' ELSE 'offer' END);
    EXECUTE format(
      'CREATE TRIGGER crossrem_catalog_deleted AFTER DELETE
       ON public.%I FOR EACH ROW WHEN (OLD.product_id IS NOT NULL)
       EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal(%L)',
      relation, CASE WHEN relation = 'product_variants' THEN 'variant' ELSE 'offer' END);
  END LOOP;
END $$;

-- Only the server can sign this action. Read the candidates from the signed
-- payload itself so a caller cannot substitute a different list or tenant.
CREATE FUNCTION public.read_crossrem_catalog_withdrawals(
  p_merchant_id uuid, p_route_proof jsonb
) RETURNS TABLE(fingerprint text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE candidates jsonb;
BEGIN
  IF pg_catalog.pg_column_size(p_route_proof) > 16384 OR
     private.verify_shipping_quote_route_proof(
       p_route_proof, 'read_crossrem_catalog_withdrawals', p_merchant_id, p_merchant_id
     ) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'invalid_catalog_proof' USING ERRCODE='42501';
  END IF;
  candidates := (p_route_proof->>'payload_text')::jsonb->'fingerprints';
  IF jsonb_typeof(candidates) IS DISTINCT FROM 'array'
    OR jsonb_array_length(candidates) NOT BETWEEN 1 AND 80
    OR NOT EXISTS (SELECT FROM public.resolve_public_feed_merchant(p_merchant_id::text, false))
  THEN
    RAISE EXCEPTION 'invalid_catalog_lookup' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT w.fingerprint FROM public.crossrem_catalog_withdrawals w
    WHERE w.merchant_id = p_merchant_id
      AND w.fingerprint IN (SELECT jsonb_array_elements_text(candidates));
END $$;
REVOKE ALL ON FUNCTION public.read_crossrem_catalog_withdrawals(uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.read_crossrem_catalog_withdrawals(uuid,jsonb) TO anon;
