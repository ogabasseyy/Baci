BEGIN;
-- Provider order IDs are globally unique in the existing cache. A conflict
-- update must not repurpose a row (including its delivery history) for a
-- different destination. Check the locked row, not a pre-upsert snapshot.
CREATE FUNCTION public.guard_jumia_cache_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (NEW.merchant_id, NEW.jumia_shop_id, NEW.jumia_order_id, NEW.manual_origin)
     IS DISTINCT FROM
     (OLD.merchant_id, OLD.jumia_shop_id, OLD.jumia_order_id, OLD.manual_origin)
     OR (OLD.notification_sent AND NOT NEW.notification_sent) THEN
    RAISE EXCEPTION 'Jumia cache identity mismatch';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_jumia_cache_identity() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_jumia_cache_identity BEFORE UPDATE ON public.jumia_orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_jumia_cache_identity();
COMMIT;
