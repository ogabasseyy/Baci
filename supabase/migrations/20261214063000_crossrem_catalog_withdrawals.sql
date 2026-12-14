-- Only explicit withdrawals can explain a missing item in a replacement feed.
-- Existing generation triggers invalidate the snapshot in this same transaction.
CREATE TABLE public.crossrem_catalog_withdrawals (
  merchant_id uuid NOT NULL REFERENCES public.crossrem_catalog_generations(merchant_id) ON DELETE CASCADE,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (merchant_id, fingerprint)
);
ALTER TABLE public.crossrem_catalog_withdrawals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crossrem_catalog_withdrawals FROM PUBLIC, anon, authenticated;
GRANT SELECT (merchant_id, fingerprint) ON public.crossrem_catalog_withdrawals TO anon, authenticated;
CREATE POLICY read_published_crossrem_withdrawals ON public.crossrem_catalog_withdrawals
FOR SELECT TO anon, authenticated USING (EXISTS (
  SELECT 1 FROM public.crossrem_catalog_generations g
  WHERE g.merchant_id = crossrem_catalog_withdrawals.merchant_id
));

CREATE FUNCTION public.track_crossrem_catalog_withdrawal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  source_row record;
  withdrawn boolean := TG_OP = 'DELETE';
  identity_key text;
  digest_key text;
BEGIN
  IF withdrawn THEN source_row := OLD; ELSE source_row := NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crossrem_catalog_generations
                 WHERE merchant_id = source_row.merchant_id) THEN
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'products' THEN
    identity_key := 'product:' || source_row.id::text;
    withdrawn := withdrawn OR source_row.status = 'archived';
  ELSE
    identity_key := TG_ARGV[0] || ':' || source_row.product_id::text || ':' || source_row.id::text;
  END IF;
  digest_key := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    source_row.merchant_id::text || ':' || identity_key, 'UTF8')), 'hex');
  IF withdrawn THEN
    INSERT INTO public.crossrem_catalog_withdrawals (merchant_id, fingerprint)
    VALUES (source_row.merchant_id, digest_key) ON CONFLICT DO NOTHING;
  ELSE
    -- Recreated and restored identities must pass normal completeness checks.
    DELETE FROM public.crossrem_catalog_withdrawals
    WHERE merchant_id = source_row.merchant_id AND fingerprint = digest_key;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.track_crossrem_catalog_withdrawal() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, status ON public.products
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('product');
CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, product_id ON public.product_variants
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('variant');
CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, product_id ON public.product_offers
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('offer');
