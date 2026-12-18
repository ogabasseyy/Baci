-- Synthetic, rollback-only contract against the replayed schema.
BEGIN;
-- Merchant inserts require an audit actor on the fully migrated schema.
-- Match the companion withdrawal fixture and scope the claim to this transaction.
SELECT set_config('request.jwt.claim.role', 'service_role', true);
DO $test$
DECLARE
  m uuid := gen_random_uuid();
  other_m uuid := gen_random_uuid();
  other_p uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  v uuid := gen_random_uuid();
  before_move uuid;
  first_key text := encode(sha256(convert_to(m::text || ':variant:' || a::text || ':' || v::text || ':new','UTF8')), 'hex');
  second_key text := encode(sha256(convert_to(m::text || ':variant:' || b::text || ':' || v::text || ':new','UTF8')), 'hex');
  third_key text := encode(sha256(convert_to(m::text || ':variant:' || b::text || ':' || v::text || ':used','UTF8')), 'hex');
BEGIN
  INSERT INTO public.merchants(id,email,business_name,slug,is_published)
    VALUES (m,'variant-lifecycle@example.com','Variant Lifecycle','variant-lifecycle',true);
  INSERT INTO public.crossrem_catalog_generations(merchant_id) VALUES (m);
  INSERT INTO public.products(id,merchant_id,name,price,slug,status,manage_stock,stock_quantity)
    VALUES (a,m,'Original phone',100,'original-phone','active',true,1),
           (b,m,'Moved phone',100,'moved-phone','draft',true,1);
  INSERT INTO public.product_variants(id,merchant_id,product_id,condition,sku,stock_quantity)
    VALUES (v,m,a,'new','CROSSREM-MOVE',1);
  UPDATE public.product_variants SET stock_quantity=0,condition=condition WHERE id=v;
  IF EXISTS (SELECT FROM public.crossrem_catalog_withdrawals WHERE merchant_id=m)
    THEN RAISE EXCEPTION 'stock change marked a live identity withdrawn'; END IF;

  SELECT revision INTO STRICT before_move FROM public.crossrem_catalog_generations WHERE merchant_id=m;
  UPDATE public.product_variants SET product_id=b WHERE id=v;
  IF NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals w
      JOIN public.crossrem_catalog_generations g USING (merchant_id)
      WHERE w.merchant_id=m AND w.source_id=v AND w.fingerprint=first_key AND g.revision<>before_move)
    THEN RAISE EXCEPTION 'move did not withdraw the old identity and invalidate the snapshot'; END IF;

  UPDATE public.product_variants SET condition='used' WHERE id=v;
  UPDATE public.product_variants SET product_id=product_id WHERE id=v;
  IF (SELECT count(*) FROM public.crossrem_catalog_withdrawals WHERE merchant_id=m
      AND fingerprint IN (first_key,second_key))<>2 OR EXISTS
      (SELECT FROM public.crossrem_catalog_withdrawals WHERE merchant_id=m AND fingerprint=third_key)
    THEN RAISE EXCEPTION 'condition change lost history or withdrew current variant'; END IF;

  DELETE FROM public.product_variants WHERE id=v;
  IF (SELECT count(*) FROM public.crossrem_catalog_withdrawals WHERE merchant_id=m
      AND fingerprint IN (first_key,second_key,third_key))<>3
    THEN RAISE EXCEPTION 'deletion lost a previous withdrawal'; END IF;
  INSERT INTO public.product_variants(id,merchant_id,product_id,condition,sku,stock_quantity)
    VALUES (v,m,b,'used','CROSSREM-MOVE',1);
  UPDATE public.product_variants SET product_id=a, condition='new' WHERE id=v;
  IF (SELECT count(*) FROM public.crossrem_catalog_withdrawals WHERE merchant_id=m
      AND fingerprint IN (second_key,third_key))<>2 OR EXISTS
      (SELECT FROM public.crossrem_catalog_withdrawals WHERE merchant_id=m AND fingerprint=first_key)
    THEN RAISE EXCEPTION 'restoration must clear only the returning identity'; END IF;
  -- Deleting and recreating the same UUID for another merchant invalidates
  -- all former-owner evidence, even without a second feed enrollment.
  INSERT INTO public.merchants(id,email,business_name,slug,is_published)
    VALUES (other_m,'other-variant@example.com','Other Variant','other-variant',true);
  INSERT INTO public.products(id,merchant_id,name,price,slug,status,manage_stock,stock_quantity)
    VALUES (other_p,other_m,'Other phone',100,'other-phone','active',true,1);
  DELETE FROM public.product_variants WHERE id=v;
  SELECT revision INTO STRICT before_move FROM public.crossrem_catalog_generations WHERE merchant_id=m;
  INSERT INTO public.product_variants(id,merchant_id,product_id,condition,sku,stock_quantity)
    VALUES (v,other_m,other_p,'new','OTHER-MOVE',1);
  IF EXISTS (SELECT FROM public.crossrem_catalog_withdrawals WHERE source_kind='variant' AND source_id=v)
      OR EXISTS (SELECT FROM public.crossrem_catalog_generations WHERE merchant_id=m AND revision=before_move)
    THEN RAISE EXCEPTION 'variant reuse failed to clear former merchant history and cache'; END IF;
END $test$;
ROLLBACK;
