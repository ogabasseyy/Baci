-- A reassignment is not a deletion. Clear evidence only for the incoming
-- identity and leave unexplained gaps blocked until the binding is reviewed.
CREATE OR REPLACE FUNCTION public.track_crossrem_catalog_withdrawal()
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
    -- Older product keys could have been generated for an archived insert.
    identity_key := 'product-v2:' || source_row.id::text;
    IF TG_OP = 'UPDATE' AND NEW.status = 'archived' THEN
      IF (NEW.merchant_id, NEW.id) IS NOT DISTINCT FROM (OLD.merchant_id, OLD.id) THEN
        IF OLD.status = 'archived' THEN RETURN NULL; END IF;
        withdrawn := true;
      END IF;
    END IF;
  ELSE
    -- An unknown condition cannot verify any pinned sellable identity.
    IF source_row.condition IS NULL THEN RETURN NULL; END IF;
    identity_key := TG_ARGV[0] || ':' || source_row.product_id::text || ':' ||
                    source_row.id::text || ':' || source_row.condition::text;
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

DROP TRIGGER crossrem_catalog_withdrawal ON public.product_variants;
CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, product_id, condition ON public.product_variants
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('variant');
DROP TRIGGER crossrem_catalog_withdrawal ON public.product_offers;
CREATE TRIGGER crossrem_catalog_withdrawal
AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, product_id, condition ON public.product_offers
FOR EACH ROW EXECUTE FUNCTION public.track_crossrem_catalog_withdrawal('offer');
