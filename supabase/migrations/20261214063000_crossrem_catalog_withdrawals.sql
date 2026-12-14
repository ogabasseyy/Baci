-- Install private evidence, triggers and the verified historical archive
-- in one migration transaction. Leave no partially readable intermediate state.
-- Replay may execute statements in autocommit mode. One DO statement also
-- works inside the release runner's transaction without committing its work.
DO $install$
BEGIN
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.products, public.product_variants, public.product_offers
  IN SHARE ROW EXCLUSIVE MODE;

-- Only explicit withdrawals can explain a missing item in a replacement feed.
-- Existing generation triggers invalidate the snapshot in this same transaction.
CREATE TABLE public.crossrem_catalog_withdrawals (
  merchant_id uuid NOT NULL REFERENCES public.crossrem_catalog_generations(merchant_id) ON DELETE CASCADE,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  source_kind text NOT NULL CHECK (source_kind IN ('product', 'variant', 'offer')),
  source_id uuid NOT NULL,
  UNIQUE (source_kind, source_id),
  PRIMARY KEY (merchant_id, fingerprint)
);
ALTER TABLE public.crossrem_catalog_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crossrem_catalog_withdrawals FROM PUBLIC, anon, authenticated;

-- IDs are primary keys within each source table. Keep that stable key private
-- so reuse invalidates earlier evidence even if the sellable identity changed.
CREATE OR REPLACE FUNCTION public.track_crossrem_catalog_withdrawal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  source_row record;
  withdrawn boolean := TG_OP = 'DELETE';
  identity_key text;
  digest_key text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    source_row := OLD;
  ELSE
    source_row := NEW;
    IF TG_TABLE_NAME = 'products' AND TG_OP = 'UPDATE' THEN
      -- An archived product may itself be re-keyed during restoration.
      IF OLD.id IS DISTINCT FROM NEW.id THEN
        DELETE FROM public.crossrem_catalog_withdrawals
        WHERE source_kind = 'product' AND source_id = OLD.id AND merchant_id = OLD.merchant_id;
      END IF;
      IF NEW.status = 'archived' AND (NEW.merchant_id, NEW.id) IS NOT DISTINCT FROM (OLD.merchant_id, OLD.id) THEN
        IF OLD.status = 'archived' THEN RETURN NULL; END IF;
        withdrawn := true;
      END IF;
    END IF;

    -- Do this before checking enrollment or condition. The new owner might
    -- have no partner feed. Its write will not bump the former owner's revision.
    WITH cleared AS (
      DELETE FROM public.crossrem_catalog_withdrawals w
      WHERE w.source_kind = TG_ARGV[0] AND w.source_id = NEW.id
      RETURNING w.merchant_id
    )
    UPDATE public.crossrem_catalog_generations g SET revision = pg_catalog.gen_random_uuid()
    FROM cleared WHERE g.merchant_id = cleared.merchant_id
      AND g.merchant_id IS DISTINCT FROM NEW.merchant_id;
    IF NOT withdrawn THEN RETURN NULL; END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crossrem_catalog_generations
                 WHERE merchant_id = source_row.merchant_id) THEN
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'products' THEN
    identity_key := 'product-v2:' || source_row.id::text;
  ELSE
    IF source_row.product_id IS NULL OR source_row.condition IS NULL THEN RETURN NULL; END IF;
    identity_key := TG_ARGV[0] || ':' || source_row.product_id::text || ':' ||
                    source_row.id::text || ':' || source_row.condition::text;
  END IF;
  digest_key := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    source_row.merchant_id::text || ':' || identity_key, 'UTF8')), 'hex');
  INSERT INTO public.crossrem_catalog_withdrawals (merchant_id, fingerprint, source_kind, source_id)
  VALUES (source_row.merchant_id, digest_key, TG_ARGV[0], source_row.id)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.track_crossrem_catalog_withdrawal() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, status ON public.products
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('product');
CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, product_id, condition ON public.product_variants
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('variant');
CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, product_id, condition ON public.product_offers
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('offer');

-- Seed only the verified Lenovo archive if the original Used variant still matches.
WITH seeded AS (
INSERT INTO public.crossrem_catalog_withdrawals (merchant_id, source_kind, source_id, fingerprint)
SELECT p.merchant_id, 'product', p.id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
  p.merchant_id::text || ':product-v2:' || p.id::text, 'UTF8')), 'hex')
FROM public.products p
JOIN public.crossrem_catalog_generations g ON g.merchant_id = p.merchant_id
JOIN public.product_variants v ON v.merchant_id = p.merchant_id AND v.product_id = p.id
WHERE p.merchant_id = '6b5cb8a4-5575-456c-b936-8cdfae30db74'
  AND p.id = '91c5141c-f533-4502-8f82-20a6514dc251' AND p.status = 'archived'
  AND v.id = 'a49c70f5-ba08-4ee5-8d22-008a105e31d1' AND v.condition = 'used'
ON CONFLICT DO NOTHING RETURNING merchant_id
)
UPDATE public.crossrem_catalog_generations SET revision = pg_catalog.gen_random_uuid()
WHERE merchant_id IN (SELECT merchant_id FROM seeded);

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
END
$install$;
