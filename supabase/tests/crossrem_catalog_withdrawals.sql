-- Disposable replay only. All synthetic data and signing material roll back.
-- Refuse to use or replace an existing server signing key.
BEGIN;
SELECT set_config('request.jwt.claim.role', 'service_role', true);
DO $$
DECLARE
  merchant uuid := gen_random_uuid();
  lookup_merchant uuid;
  product uuid := gen_random_uuid();
  prior_revision uuid;
  other_merchant uuid := gen_random_uuid();
  variant uuid := gen_random_uuid();
  offer uuid := gen_random_uuid();
  candidates text[];
  proof jsonb;
  action text := 'read_crossrem_catalog_withdrawals';
  version text := 'baci-shipping-quote-proof:v1';
  issued text := now()::text;
  body text;
  signing_key text := gen_random_uuid()::text;
  marker text := encode(sha256(convert_to(merchant::text || ':product-v2:' || product::text, 'UTF8')), 'hex');
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    CREATE SCHEMA IF NOT EXISTS vault;
    CREATE TABLE vault.decrypted_secrets(name text, decrypted_secret text);
    INSERT INTO vault.decrypted_secrets VALUES ('service_role_key',signing_key);
  ELSE
    IF EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name='service_role_key') THEN
      RAISE EXCEPTION 'CrossRem replay requires an isolated database';
    END IF;
    PERFORM vault.create_secret(signing_key,'service_role_key');
  END IF;

  IF has_any_column_privilege('anon','public.crossrem_catalog_withdrawals','SELECT')
    OR has_any_column_privilege('authenticated','public.crossrem_catalog_withdrawals','SELECT')
    OR NOT has_function_privilege('anon','public.read_crossrem_catalog_withdrawals(uuid,jsonb)','EXECUTE')
  THEN RAISE EXCEPTION 'unexpected withdrawal privileges'; END IF;

  INSERT INTO public.merchants (id,email,business_name,slug)
  VALUES (merchant,'withdrawal-replay@example.com','Withdrawal Replay','withdrawal-replay');
  INSERT INTO public.merchants (id,email,business_name,slug)
  VALUES (other_merchant,'withdrawal-other@example.com','Other Replay','other-withdrawal-replay');
  UPDATE public.merchants SET is_published=true WHERE id IN (merchant,other_merchant);
  INSERT INTO public.crossrem_catalog_generations (merchant_id) VALUES (merchant),(other_merchant);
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

  INSERT INTO public.product_variants (id,merchant_id,product_id,sku,condition,stock_quantity)
  VALUES (variant,merchant,product,'WITHDRAW-REPLAY','new',1);
  DELETE FROM public.product_variants WHERE id=variant;
  INSERT INTO public.product_offers (id,merchant_id,product_id,condition,price,stock_quantity,status)
  VALUES (offer,merchant,product,'used',100,1,'active');
  DELETE FROM public.product_offers WHERE id=offer;
  candidates := ARRAY[
    encode(sha256(convert_to(merchant::text || ':variant:' || product::text || ':' || variant::text || ':new','UTF8')), 'hex'),
    encode(sha256(convert_to(merchant::text || ':offer:' || product::text || ':' || offer::text || ':used','UTF8')), 'hex')
  ];
  body := jsonb_build_object('fingerprints',candidates)::text;
  -- Sign the very same candidate list separately for two eligible merchants.
  FOR i IN 1..2 LOOP
    lookup_merchant := CASE WHEN i=1 THEN merchant ELSE other_merchant END;
    proof := jsonb_build_object('action',action,'merchant_id',lookup_merchant,'subject_id',lookup_merchant,
      'issued_at',issued,'payload_text',body,'version',version,'signature',
      encode(extensions.hmac(concat_ws(E'\n','baci:shipping-quote-rpc:v1',version,
        action,lookup_merchant,lookup_merchant,issued,body),signing_key,'sha256'),'hex'));
    SET LOCAL ROLE anon;
    IF (SELECT count(DISTINCT fingerprint) FROM public.read_crossrem_catalog_withdrawals(lookup_merchant,proof)
        WHERE fingerprint=ANY(candidates)) <> (CASE WHEN i=1 THEN 2 ELSE 0 END) THEN
      RAISE EXCEPTION 'signed child lookup failed merchant isolation';
    END IF;
    RESET ROLE;
  END LOOP;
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
