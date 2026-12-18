SAVEPOINT legacy_conflict;
ALTER TABLE public.products ADD COLUMN color_images jsonb;
ALTER TABLE public.product_variants ADD COLUMN images jsonb, ADD COLUMN primary_image text;
ALTER TABLE public.categories ADD COLUMN name text;
UPDATE public.merchants SET slug='ogabassey' WHERE id='20000000-0000-4000-8000-000000000001';
INSERT INTO public.products(id,merchant_id,status,slug,name,condition,price,has_variants,manage_stock,inventory_tracking_policy,stock_quantity,stock)
VALUES(md5('simple')::uuid,'20000000-0000-4000-8000-000000000001','active','simple','Simple','new',300000,false,true,'off',0,0);
DO $$
DECLARE inst uuid:='30000000-0000-4000-8000-000000000003';
DECLARE pid text:=md5('simple')::uuid::text;
DECLARE eid text:='baci-'||encode(sha256(convert_to('["'||inst||'","product:'||pid||'"]','UTF8')),'hex');
DECLARE ids jsonb:=jsonb_build_object(eid,encode(sha256(convert_to('["product","'||pid||'","new",[]]','UTF8')),'hex'));
DECLARE items jsonb:=jsonb_build_array(jsonb_build_object('external_id',eid,'title','Simple — new','price_naira',300000,'stock_quantity',0,'product_url','https://ogabassey.com/products/simple'));
DECLARE rid uuid;
DECLARE original text;
BEGIN
 SELECT id INTO STRICT rid FROM private.brilstash_full_releases WHERE installation_id=inst AND revoked_at IS NULL;
 original:=private.brilstash_source_fingerprint(inst);
 IF original IS NULL OR NOT private.brilstash_candidate_inventory_ok(rid,items,ids) THEN RAISE EXCEPTION 'invalid genuine zero'; END IF;
 UPDATE public.products SET stock=1 WHERE id=pid::uuid;
 IF private.brilstash_source_fingerprint(inst) IS NOT DISTINCT FROM original OR private.brilstash_candidate_inventory_ok(rid,items,ids)
 THEN RAISE EXCEPTION 'accepted conflicting legacy quantity'; END IF;
END $$;
ROLLBACK TO legacy_conflict;
