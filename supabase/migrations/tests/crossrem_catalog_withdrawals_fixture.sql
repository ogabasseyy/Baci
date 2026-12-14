-- Empty disposable database only: psql -X -v ON_ERROR_STOP=1 -d <empty_disposable_db> -f supabase/migrations/tests/crossrem_catalog_withdrawals_fixture.sql
-- The disposable CI job runs this first. DB replay separately tests the migrated schema.
-- Disposable database only. Reuse the actual generation triggers and policies.
BEGIN;
\ir crossrem_catalog_generations_fixture.sql
TRUNCATE public.products, public.product_variants, public.product_offers;
-- Use the production proof verifier with an isolated dummy Vault.
CREATE SCHEMA private;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO anon;
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets(name text, decrypted_secret text);
INSERT INTO vault.decrypted_secrets VALUES ('service_role_key','fixture-only');
CREATE TABLE public.shipping_quotes(id uuid, merchant_id uuid, session_id text, expires_at timestamptz);
\ir ../20261024160001_attested_storefront_shipping_quotes.sql

-- The verified historic Lenovo archive predates the triggers.
INSERT INTO public.merchants(id,is_published) VALUES ('6b5cb8a4-5575-456c-b936-8cdfae30db74',true);
INSERT INTO public.crossrem_catalog_generations(merchant_id) SELECT id FROM public.merchants;
INSERT INTO public.products(id,merchant_id,status)
SELECT '91c5141c-f533-4502-8f82-20a6514dc251',id,'archived' FROM public.merchants;
INSERT INTO public.product_variants(id,merchant_id,product_id,condition)
SELECT 'a49c70f5-ba08-4ee5-8d22-008a105e31d1',merchant_id,id,'used' FROM public.products;
-- A failed rollout must not leave a readable table, function or trigger.
SAVEPOINT failed_install;
\ir ../20261214063000_crossrem_catalog_withdrawals.sql
ROLLBACK TO SAVEPOINT failed_install;
DO $$ BEGIN
  ASSERT to_regclass('public.crossrem_catalog_withdrawals') IS NULL;
  ASSERT to_regprocedure('public.track_crossrem_catalog_withdrawal()') IS NULL;
  ASSERT to_regprocedure('public.read_crossrem_catalog_withdrawals(uuid,jsonb)') IS NULL;
END $$;
SAVEPOINT install;
\ir ../20261214063000_crossrem_catalog_withdrawals.sql
RELEASE SAVEPOINT install;

CREATE FUNCTION pg_temp.lookup_proof(merchant uuid, candidates text[]) RETURNS jsonb
LANGUAGE sql AS $$
  WITH payload AS (
    SELECT jsonb_build_object('fingerprints',candidates)::text AS body,
      now()::text AS issued, 'read_crossrem_catalog_withdrawals'::text AS action,
      'baci-shipping-quote-proof:v1'::text AS version
  )
  SELECT jsonb_build_object('action',action,'merchant_id',merchant,'subject_id',merchant,
    'issued_at',issued,'payload_text',body,'version',version,'signature',
    encode(extensions.hmac(concat_ws(E'\n','baci:shipping-quote-rpc:v1',version,
      action,merchant,merchant,issued,body),'fixture-only','sha256'),'hex')) FROM payload;
$$;

DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.crossrem_catalog_withdrawals)=1;
END $$;
SET ROLE anon;
DO $$
DECLARE
  m uuid := '6b5cb8a4-5575-456c-b936-8cdfae30db74';
  k text := encode(sha256(convert_to(m::text || ':product-v2:91c5141c-f533-4502-8f82-20a6514dc251','UTF8')), 'hex');
  proof jsonb := pg_temp.lookup_proof(m,ARRAY[k]);
BEGIN
  ASSERT (SELECT fingerprint=k FROM public.read_crossrem_catalog_withdrawals(m,proof));
  ASSERT NOT EXISTS (SELECT FROM public.read_crossrem_catalog_withdrawals(m,pg_temp.lookup_proof(m,ARRAY[repeat('a',64)])));
  BEGIN
    PERFORM * FROM public.read_crossrem_catalog_withdrawals(m,'{}');
    RAISE EXCEPTION 'unsigned request accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.read_crossrem_catalog_withdrawals(gen_random_uuid(),proof);
    RAISE EXCEPTION 'wrong merchant accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.read_crossrem_catalog_withdrawals(m,proof || '{"payload_text":"{}"}');
    RAISE EXCEPTION 'payload substitution accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
UPDATE public.products SET status='active';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
-- After cutover the same bound product can be archived and restored again
-- without any change to the registry, even if its stock stays the same.
CREATE TEMP TABLE before_archive AS SELECT * FROM public.crossrem_catalog_generations;
UPDATE public.products SET status='archived';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM before_archive JOIN public.crossrem_catalog_generations USING (merchant_id,revision));
END $$;
SET ROLE anon;
DO $$
DECLARE
  m uuid := '6b5cb8a4-5575-456c-b936-8cdfae30db74';
  k text := encode(sha256(convert_to(m::text || ':product-v2:91c5141c-f533-4502-8f82-20a6514dc251','UTF8')), 'hex');
BEGIN
  ASSERT (SELECT fingerprint=k FROM public.read_crossrem_catalog_withdrawals(m,pg_temp.lookup_proof(m,ARRAY[k])));
  BEGIN
    PERFORM * FROM public.read_crossrem_catalog_withdrawals(m,pg_temp.lookup_proof(m,array_fill(k,ARRAY[81])));
    RAISE EXCEPTION 'oversized candidate set accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
UPDATE public.products SET status='active';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
TRUNCATE public.products, public.product_variants, public.merchants CASCADE;

INSERT INTO public.merchants(id,is_published) VALUES
 ('00000000-0000-0000-0000-000000000001',true),
 ('00000000-0000-0000-0000-000000000002',true);
INSERT INTO public.crossrem_catalog_generations(merchant_id) VALUES ('00000000-0000-0000-0000-000000000001');
INSERT INTO public.products(id,merchant_id,status)
SELECT id,id,'active' FROM public.merchants;
INSERT INTO public.product_variants(id,merchant_id,product_id,condition)
SELECT id,id,id,'new' FROM public.products;
-- Inserting an archived product and moving an identity do not prove withdrawal.
SAVEPOINT reassignment;
INSERT INTO public.products(id,merchant_id,status)
SELECT gen_random_uuid(),merchant_id,'archived' FROM public.crossrem_catalog_generations;
UPDATE public.product_variants SET product_id=gen_random_uuid();
UPDATE public.products SET merchant_id='00000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
ROLLBACK TO SAVEPOINT reassignment;
CREATE TEMP TABLE initial AS SELECT * FROM public.crossrem_catalog_generations;
SAVEPOINT deletion;
DELETE FROM public.product_variants;
ROLLBACK TO SAVEPOINT deletion;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
DELETE FROM public.product_variants;

DO $$ BEGIN
  ASSERT (SELECT count(fingerprint) FROM public.crossrem_catalog_withdrawals) = 1;
  ASSERT (SELECT fingerprint = encode(sha256(convert_to(merchant_id::text ||
    ':variant:' || merchant_id::text || ':' || merchant_id::text || ':new', 'UTF8')), 'hex')
    FROM public.crossrem_catalog_withdrawals);
  ASSERT NOT has_any_column_privilege('anon','public.crossrem_catalog_withdrawals','SELECT');
  ASSERT NOT has_any_column_privilege('authenticated','public.crossrem_catalog_withdrawals','SELECT');
  ASSERT NOT has_table_privilege('anon','public.crossrem_catalog_withdrawals','INSERT');
  ASSERT NOT has_table_privilege('authenticated','public.crossrem_catalog_withdrawals','UPDATE');
END $$;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM initial JOIN public.crossrem_catalog_generations USING (merchant_id,revision));
END $$;
UPDATE public.merchants SET is_published=false;
SET ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM fingerprint FROM public.crossrem_catalog_withdrawals;
    RAISE EXCEPTION 'anonymous enumeration allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
INSERT INTO public.product_variants(id,merchant_id,product_id,condition) SELECT id,id,id,'new' FROM public.products;
-- Returning to the deleted condition clears its old marker.
UPDATE public.product_variants SET condition='open_box';
DELETE FROM public.product_variants;
INSERT INTO public.product_variants(id,merchant_id,product_id,condition)
SELECT id,id,id,'new' FROM public.products;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.crossrem_catalog_withdrawals)=1;
END $$;
UPDATE public.product_variants SET condition='open_box';
UPDATE public.products SET status='draft';
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
UPDATE public.products SET status='archived';
UPDATE public.products SET status=status;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.crossrem_catalog_withdrawals)=1;
END $$;
UPDATE public.products SET status='active';
INSERT INTO public.product_offers(id,merchant_id,product_id,status,condition) SELECT id,id,id,'sold_out','used' FROM public.products;
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT FROM public.crossrem_catalog_withdrawals);
END $$;
DELETE FROM public.product_offers;
DO $$ BEGIN
  ASSERT (SELECT fingerprint = encode(sha256(convert_to(merchant_id::text ||
    ':offer:' || merchant_id::text || ':' || merchant_id::text || ':used', 'UTF8')), 'hex')
    FROM public.crossrem_catalog_withdrawals);
END $$;
DELETE FROM public.products;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.crossrem_catalog_withdrawals)=2;
END $$;

INSERT INTO public.product_variants(id,merchant_id,product_id,condition)
SELECT gen_random_uuid(),merchant_id,NULL,'new' FROM public.crossrem_catalog_generations;
INSERT INTO public.product_offers(id,merchant_id,product_id,condition)
SELECT gen_random_uuid(),merchant_id,NULL,'new' FROM public.crossrem_catalog_generations;
DELETE FROM public.product_variants WHERE product_id IS NULL;
DELETE FROM public.product_offers WHERE product_id IS NULL;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.crossrem_catalog_withdrawals)=2;
END $$;
ROLLBACK;
