SAVEPOINT full_feed;
INSERT INTO public.products(id,merchant_id,status,slug,condition,price,has_variants,manage_stock,inventory_tracking_policy)
VALUES ('49000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','active','expanded','new',300000,true,true,'off');
INSERT INTO public.product_variants(id,merchant_id,product_id,is_inventory_anchor,stock_quantity)
SELECT md5('full-'||n)::uuid,'20000000-0000-4000-8000-000000000001',
  '49000000-0000-4000-8000-000000000001',false,100 FROM generate_series(1,100) n;
UPDATE public.product_variants SET attributes='{"ram":8.0}' WHERE id=md5('full-1')::uuid;
INSERT INTO public.products(id,merchant_id,status,slug,condition,price,has_variants,has_condition_offers,manage_stock,inventory_tracking_policy)
VALUES ('49000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001','active','expanded-offer','new',200000,false,true,true,'off');
INSERT INTO public.product_offers(id,merchant_id,product_id,condition,status,price,stock_quantity)
VALUES (md5('full-2')::uuid,'20000000-0000-4000-8000-000000000001','49000000-0000-4000-8000-000000000002','used','active',300000,100);
UPDATE public.products SET name='  <b>Expanded</b> — fixture' WHERE slug IN ('expanded','expanded-offer');
CREATE FUNCTION fixture.full_id(n integer) RETURNS text LANGUAGE sql AS $$
  SELECT 'baci-' || encode(sha256(convert_to('["30000000-0000-4000-8000-000000000003","' || CASE WHEN n=2 THEN 'offer:' ELSE 'variant:' END ||
    md5('full-'||n)::uuid::text || '"]','UTF8')),'hex')
$$;
CREATE FUNCTION fixture.full_page(page integer, digest text DEFAULT repeat('e',64), bearer text DEFAULT repeat('p',43))
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE issued text := floor(extract(epoch FROM statement_timestamp()))::bigint::text;
BEGIN
  PERFORM set_config('request.headers', jsonb_build_object('x-baci-brilstash-ingress', issued || '.' ||
    encode(extensions.hmac('baci:brilstash-feed:v1:' || issued || ':' || bearer, repeat('a',64), 'sha256'),'hex'))::text,true);
  RETURN public.read_brilstash_full_page(bearer,page,100,250000,digest);
END $$;
DO $$
DECLARE pilot jsonb := fixture.read_brilstash_page(repeat('p',43),1,100,250000);
DECLARE stage text;
DECLARE expiring text;
BEGIN
  IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'default exposure'; END IF;
  SELECT jsonb_build_object('installationId','30000000-0000-4000-8000-000000000003',
    'merchantId','20000000-0000-4000-8000-000000000001','pilotDigest',pilot->>'payloadDigest',
    'sourceTime',statement_timestamp(),'rejected','[]'::jsonb,'digest',repeat('e',64),
    'identities',jsonb_object_agg(fixture.full_id(n),encode(sha256(convert_to(
      CASE WHEN n=2 THEN '["offer","49000000-0000-4000-8000-000000000002","used",[]]' ELSE '["variant","49000000-0000-4000-8000-000000000001","new",' || CASE WHEN n=1 THEN '[["ram","8"]]' ELSE '[]' END || ']' END,'UTF8')),'hex')),
    'products',(pilot->'products') || jsonb_agg((pilot->'products'->0) || jsonb_build_object(
      'external_id',fixture.full_id(n),'title','Expanded — fixture — '||CASE n WHEN 1 THEN '8 — new' WHEN 2 THEN 'used' ELSE 'new' END,'price_naira',300000,'product_url',
      CASE WHEN n=2 THEN 'https://ogabassey.com/products/expanded-offer?offer_id='||md5('full-2')::uuid||'&condition=used'
      ELSE 'https://ogabassey.com/products/expanded?variantId='||md5('full-'||n)::uuid||'&condition=new' END) ORDER BY n))::text
    INTO stage FROM generate_series(1,100) n;
  BEGIN
    PERFORM private.release_brilstash_full(stage,repeat('e',64),repeat('0',64),'fixture');
    RAISE EXCEPTION 'accepted wrong file';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    expiring := jsonb_set(stage::jsonb,'{sourceTime}',
      to_jsonb(statement_timestamp() - interval '26 hours' + interval '1 microsecond'))::text;
    PERFORM private.release_brilstash_full(expiring,repeat('e',64),
      encode(sha256(convert_to(expiring,'UTF8')),'hex'),'fixture');
    RAISE EXCEPTION 'release allowed expiry during publication';
  EXCEPTION WHEN check_violation THEN NULL; END;
  PERFORM private.release_brilstash_full(stage,repeat('e',64),encode(sha256(convert_to(stage,'UTF8')),'hex'),'fixture');
END $$;
SET LOCAL ROLE anon;
DO $$
DECLARE result jsonb := fixture.full_page(2);
BEGIN
  IF result->>'totalCount' IS DISTINCT FROM '107' OR result->>'totalPages' IS DISTINCT FROM '2'
    OR jsonb_array_length(result->'products') IS DISTINCT FROM 7
    OR result->'products'->0->>'external_id' IS DISTINCT FROM fixture.full_id(94)
    OR fixture.full_page(1,repeat('f',64))->>'status' IS DISTINCT FROM 'unavailable'
    OR fixture.full_page(1,repeat('e',64),repeat('z',43))->>'status' IS DISTINCT FROM 'unauthorized'
    OR fixture.full_page(3)->>'status' IS DISTINCT FROM 'invalid_query'
  THEN RAISE EXCEPTION 'invalid expanded page %', result->>'status'; END IF;
END $$;
RESET ROLE;
SAVEPOINT changed_eligibility;
UPDATE public.products SET condition='used' WHERE slug='expanded-offer';
DO $$ BEGIN IF fixture.full_page(2)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'offer matches parent'; END IF; END $$;
ROLLBACK TO changed_eligibility;
INSERT INTO public.product_variants(id,merchant_id,product_id,is_inventory_anchor,stock_quantity)
SELECT md5('full-'||n)::uuid,'20000000-0000-4000-8000-000000000001',
  '49000000-0000-4000-8000-000000000001',false,100 FROM generate_series(101,128) n;
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'ok'
  THEN RAISE EXCEPTION '128 variants rejected'; END IF; END $$;
INSERT INTO public.product_variants(id,merchant_id,product_id,is_inventory_anchor,stock_quantity)
VALUES (md5('full-129')::uuid,'20000000-0000-4000-8000-000000000001',
  '49000000-0000-4000-8000-000000000001',false,100);
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION '129 variants served'; END IF; END $$;
ROLLBACK TO changed_eligibility;
SAVEPOINT changed_path;
UPDATE public.products SET slug='renamed' WHERE slug='expanded';
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'stale expanded URL'; END IF; END $$;
ROLLBACK TO changed_path;
UPDATE public.product_variants SET price_override=310000 WHERE id=md5('full-100')::uuid;
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'stale expanded price'; END IF; END $$;
ROLLBACK TO changed_path;
SAVEPOINT changed_selection;
UPDATE public.product_variants SET attributes='{"color":"Blue"}' WHERE id=md5('full-100')::uuid;
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'stale expanded attributes'; END IF; END $$;
ROLLBACK TO changed_selection;
UPDATE public.product_variants SET condition='used' WHERE id=md5('full-100')::uuid;
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'stale expanded condition'; END IF; END $$;
ROLLBACK TO changed_selection;
SAVEPOINT expanded_sellout;
UPDATE public.product_variants SET stock_quantity=99 WHERE id=md5('full-100')::uuid;
DO $$ BEGIN
  IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
    OR fixture.full_page(2)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'stale expanded inventory'; END IF;
END $$;
ROLLBACK TO expanded_sellout;
SAVEPOINT registered_verification_shape;
UPDATE private.brilstash_credentials
SET bearer_digest = sha256(convert_to('verify_' || repeat('d',64),'UTF8'))
WHERE installation_id='30000000-0000-4000-8000-000000000003'
  AND bearer_digest=sha256(convert_to(repeat('p',43),'UTF8'));
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF fixture.full_page(2,repeat('e',64),'verify_' || repeat('d',64))->>'status' IS DISTINCT FROM 'ok'
     OR fixture.full_page(2,repeat('e',64),'verify_' || repeat('c',64))->>'status' IS DISTINCT FROM 'unauthorized'
  THEN RAISE EXCEPTION 'registered partner credential shadowed'; END IF;
END $$;
RESET ROLE;
ROLLBACK TO registered_verification_shape;
SAVEPOINT suspended_full;
UPDATE private.brilstash_installations SET admission='suspended'
WHERE id='30000000-0000-4000-8000-000000000003';
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'suspended'; END IF; END $$;
ROLLBACK TO suspended_full;
\ir automatic.inc.sql
\ir hourly-refresh.inc.sql
SAVEPOINT age_full;
ALTER TABLE private.brilstash_full_releases DISABLE TRIGGER protect_full_release;
UPDATE private.brilstash_full_releases SET source_time = now() - interval '27 hours';
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'expired'; END IF; END $$;
ROLLBACK TO age_full;
UPDATE private.brilstash_full_releases SET revoked_at = clock_timestamp();
DO $$ BEGIN IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'revoked'; END IF; END $$;
DO $$
DECLARE prior private.brilstash_full_releases%ROWTYPE;
BEGIN
  SELECT * INTO STRICT prior FROM private.brilstash_full_releases WHERE digest=repeat('e',64);
  prior.id:=gen_random_uuid();
  prior.released_at:=clock_timestamp();
  prior.digest:=repeat('a',64);
  prior.revoked_at:=NULL;
  BEGIN
    INSERT INTO private.brilstash_full_releases SELECT prior.*;
    RAISE EXCEPTION 'replacement during an unfinished pull';
  EXCEPTION WHEN check_violation THEN NULL; END;
  INSERT INTO private.brilstash_full_drains(previous_digest,next_digest,evidence_ref)
  VALUES (repeat('e',64),repeat('b',64),'fixture-drain');
  BEGIN
    INSERT INTO private.brilstash_full_releases SELECT prior.*;
    RAISE EXCEPTION 'accepted drain for another snapshot';
  EXCEPTION WHEN check_violation THEN NULL; END;
  prior.digest:=repeat('b',64);
  INSERT INTO private.brilstash_full_releases SELECT prior.*;
  IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
    OR fixture.full_page(1,prior.digest)->>'status' IS DISTINCT FROM 'ok'
  THEN RAISE EXCEPTION 'replacement mismatch'; END IF;
END $$;
ROLLBACK TO full_feed;
RELEASE SAVEPOINT full_feed;
