-- Transactional DB replay contract. The separate scratch fixture exercises
-- signed requests with a synthetic Vault and must never run on a shared DB.
BEGIN;
SELECT set_config('request.jwt.claim.role', 'service_role', true);
DO $$
DECLARE
  merchant uuid := gen_random_uuid();
  product uuid := gen_random_uuid();
  prior_revision uuid;
  marker text := encode(sha256(convert_to(merchant::text || ':product-v2:' || product::text, 'UTF8')), 'hex');
BEGIN
  IF has_any_column_privilege('anon','public.crossrem_catalog_withdrawals','SELECT')
    OR has_any_column_privilege('authenticated','public.crossrem_catalog_withdrawals','SELECT')
    OR NOT has_function_privilege('anon','public.read_crossrem_catalog_withdrawals(uuid,jsonb)','EXECUTE')
  THEN RAISE EXCEPTION 'unexpected withdrawal privileges'; END IF;

  INSERT INTO public.merchants (id,email,business_name,slug)
  VALUES (merchant,'withdrawal-replay@example.com','Withdrawal Replay','withdrawal-replay');
  INSERT INTO public.crossrem_catalog_generations (merchant_id) VALUES (merchant);
  INSERT INTO public.products (id,merchant_id,name,price,slug,status,manage_stock,stock_quantity)
  VALUES (product,merchant,'Replay Laptop',100,'replay-laptop','active',true,2);
  SELECT revision INTO STRICT prior_revision FROM public.crossrem_catalog_generations WHERE merchant_id=merchant;
  UPDATE public.products SET status='archived' WHERE id=product;
  IF NOT EXISTS (SELECT 1 FROM public.crossrem_catalog_withdrawals w
    JOIN public.crossrem_catalog_generations g USING (merchant_id)
    WHERE w.merchant_id=merchant AND w.fingerprint=marker AND g.revision<>prior_revision)
  THEN RAISE EXCEPTION 'archive did not withdraw the product and advance the catalog'; END IF;
  UPDATE public.products SET status='active' WHERE id=product;
  IF EXISTS (SELECT 1 FROM public.crossrem_catalog_withdrawals WHERE merchant_id=merchant)
  THEN RAISE EXCEPTION 'restored product still has a withdrawal'; END IF;
END $$;

SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.read_crossrem_catalog_withdrawals(gen_random_uuid(), '{}'::jsonb);
    RAISE EXCEPTION 'unsigned withdrawal lookup accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
