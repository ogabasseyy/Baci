-- Disposable database only. Reuse the actual generation triggers and policies.
\ir crossrem_catalog_generations_fixture.sql
TRUNCATE public.products, public.product_variants, public.product_offers;
\ir ../20261214063000_crossrem_catalog_withdrawals.sql

INSERT INTO public.merchants(id,is_published) VALUES
 ('00000000-0000-0000-0000-000000000001',true),
 ('00000000-0000-0000-0000-000000000002',true);
INSERT INTO public.crossrem_catalog_generations(merchant_id) VALUES ('00000000-0000-0000-0000-000000000001');
INSERT INTO public.products(id,merchant_id,status)
SELECT id,id,'active' FROM public.merchants;
INSERT INTO public.product_variants(id,merchant_id,product_id)
SELECT id,id,id FROM public.products;
CREATE TEMP TABLE initial AS SELECT * FROM public.crossrem_catalog_generations;
BEGIN;
DELETE FROM public.product_variants;
ROLLBACK;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
DELETE FROM public.product_variants;
SET ROLE anon;
DO $$ BEGIN
  ASSERT (SELECT count(fingerprint) FROM public.crossrem_catalog_withdrawals) = 1;
  ASSERT (SELECT fingerprint = encode(sha256(convert_to(merchant_id::text ||
    ':variant:' || merchant_id::text || ':' || merchant_id::text, 'UTF8')), 'hex')
    FROM public.crossrem_catalog_withdrawals);
  ASSERT NOT has_table_privilege('anon','public.crossrem_catalog_withdrawals','INSERT');
  ASSERT NOT has_table_privilege('authenticated','public.crossrem_catalog_withdrawals','UPDATE');
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM initial JOIN public.crossrem_catalog_generations USING (merchant_id,revision));
END $$;
UPDATE public.merchants SET is_published=false;
SET ROLE anon;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT fingerprint FROM public.crossrem_catalog_withdrawals);
END $$;
RESET ROLE;
INSERT INTO public.product_variants(id,merchant_id,product_id) SELECT id,id,id FROM public.products;
UPDATE public.products SET status='draft';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
UPDATE public.products SET status='archived';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.crossrem_catalog_withdrawals)=1;
END $$;
UPDATE public.products SET status='active';
INSERT INTO public.product_offers(id,merchant_id,product_id,status) SELECT id,id,id,'sold_out' FROM public.products;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
DELETE FROM public.product_offers;
DELETE FROM public.products;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.crossrem_catalog_withdrawals)=2;
END $$;
