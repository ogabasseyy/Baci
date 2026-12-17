-- The stable variant UUID can leave several distinct partner listings in
-- succession. Keep each exact withdrawal until that identity returns.
DO $install$
BEGIN
  SET LOCAL lock_timeout = '5s';
  LOCK TABLE public.product_variants IN SHARE ROW EXCLUSIVE MODE;
  ALTER TABLE public.crossrem_catalog_withdrawals
    DROP CONSTRAINT crossrem_catalog_withdrawals_source_kind_source_id_key;
  CREATE UNIQUE INDEX crossrem_single_source_withdrawal
    ON public.crossrem_catalog_withdrawals(source_kind, source_id)
    WHERE source_kind <> 'variant';
  CREATE INDEX crossrem_variant_withdrawal_source
    ON public.crossrem_catalog_withdrawals(source_id)
    WHERE source_kind = 'variant';

  CREATE FUNCTION private.track_crossrem_variant_withdrawal()
  RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
  AS $fn$
  DECLARE
    restored text;
  BEGIN
    IF TG_OP = 'UPDATE' THEN
      IF (OLD.id, OLD.merchant_id, OLD.product_id, OLD.condition)
          IS NOT DISTINCT FROM (NEW.id, NEW.merchant_id, NEW.product_id, NEW.condition)
      THEN RETURN NULL; END IF;
    END IF;

    IF TG_OP <> 'DELETE' THEN
      restored := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        NEW.merchant_id::text || ':variant:' || NEW.product_id::text || ':' ||
        NEW.id::text || ':' || NEW.condition::text, 'UTF8')), 'hex');

      -- A different owner must never inherit evidence. Invalidate the former
      -- owner's cache even when the new merchant has no partner enrollment.
      WITH cleared AS (
        DELETE FROM public.crossrem_catalog_withdrawals w
        WHERE w.source_kind='variant' AND w.source_id=NEW.id AND
          (w.merchant_id IS DISTINCT FROM NEW.merchant_id OR w.fingerprint=restored)
        RETURNING w.merchant_id
      )
      UPDATE public.crossrem_catalog_generations g SET revision=pg_catalog.gen_random_uuid()
      FROM cleared WHERE g.merchant_id=cleared.merchant_id
        AND g.merchant_id IS DISTINCT FROM NEW.merchant_id;

      IF TG_OP = 'INSERT' THEN RETURN NULL; END IF;
      -- A transfer or incomplete destination requires independent review.
      IF OLD.merchant_id IS DISTINCT FROM NEW.merchant_id OR NEW.condition IS NULL
        OR NOT EXISTS (SELECT FROM public.products p
          WHERE p.id=NEW.product_id AND p.merchant_id=NEW.merchant_id)
      THEN RETURN NULL; END IF;
    END IF;

    -- The existing generation trigger invalidates the feed in this transaction.
    -- A missing source row during a read alone can never create this evidence.
    IF OLD.product_id IS NOT NULL AND OLD.condition IS NOT NULL THEN
      INSERT INTO public.crossrem_catalog_withdrawals(merchant_id, source_kind, source_id, fingerprint)
      SELECT g.merchant_id, 'variant', OLD.id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        OLD.merchant_id::text || ':variant:' || OLD.product_id::text || ':' ||
        OLD.id::text || ':' || OLD.condition::text, 'UTF8')), 'hex')
      FROM public.crossrem_catalog_generations g WHERE g.merchant_id=OLD.merchant_id
      ON CONFLICT DO NOTHING;
    END IF;
    RETURN NULL;
  END $fn$;
  REVOKE ALL ON FUNCTION private.track_crossrem_variant_withdrawal()
    FROM PUBLIC, anon, authenticated, service_role;
  DROP TRIGGER crossrem_catalog_withdrawal ON public.product_variants;
  CREATE TRIGGER crossrem_catalog_withdrawal
    AFTER INSERT OR DELETE OR UPDATE OF id, merchant_id, product_id, condition
    ON public.product_variants FOR EACH ROW
    EXECUTE FUNCTION private.track_crossrem_variant_withdrawal();
END
$install$;
