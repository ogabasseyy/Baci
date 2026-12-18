-- Preserve page order and the original digest across the 26-hour boundary.
SAVEPOINT hourly;
ALTER TABLE private.brilstash_full_releases DISABLE TRIGGER protect_full_release;
UPDATE private.brilstash_full_releases SET source_time=statement_timestamp()-interval '27 hours';
ALTER TABLE private.brilstash_full_releases ENABLE TRIGGER protect_full_release;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','baci_brilstash_reader'] LOOP
    IF has_function_privilege(role_name,'private.refresh_brilstash_full(uuid)','EXECUTE')
    THEN RAISE EXCEPTION 'unexpected refresh access'; END IF;
  END LOOP;
  PERFORM private.refresh_brilstash_full();
  IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'wrong merchant refreshed'; END IF;
  PERFORM private.refresh_brilstash_full('20000000-0000-4000-8000-000000000001');
  PERFORM private.refresh_brilstash_full('20000000-0000-4000-8000-000000000001');
  IF (SELECT count(*) FROM private.brilstash_full_refreshes) <> 1
    OR EXISTS (SELECT FROM private.brilstash_full_releases WHERE source_time > now()-interval '26 hours')
  THEN RAISE EXCEPTION 'refresh modified release or duplicated receipt'; END IF;
END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
  IF fixture.full_page(1)->>'payloadDigest' IS DISTINCT FROM repeat('e',64)
    OR fixture.full_page(2)->'products'->0->>'external_id' IS DISTINCT FROM fixture.full_id(94)
    OR fixture.full_page(1,repeat('e',64),repeat('z',43))->>'status' IS DISTINCT FROM 'unauthorized'
  THEN RAISE EXCEPTION 'renewed pages or credential changed'; END IF;
END $$;
RESET ROLE;
SAVEPOINT renamed_refresh;
UPDATE public.products SET name='Different model' WHERE slug='expanded';
DO $$ BEGIN
  BEGIN
    PERFORM private.refresh_brilstash_full('20000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'accepted stale title';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
ROLLBACK TO renamed_refresh;
SAVEPOINT suspended_refresh;
UPDATE private.brilstash_installations SET admission='suspended'
WHERE id='30000000-0000-4000-8000-000000000003';
DELETE FROM private.brilstash_full_refreshes;
SELECT private.refresh_brilstash_full('20000000-0000-4000-8000-000000000001');
DO $$ BEGIN
  IF EXISTS (SELECT FROM private.brilstash_full_refreshes)
    OR fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'suspension bypassed'; END IF;
END $$;
ROLLBACK TO suspended_refresh;
UPDATE private.brilstash_full_refreshes SET checked_at=statement_timestamp()-interval '26 hours';
DO $$ BEGIN
  IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'expired check'; END IF;
END $$;
UPDATE public.product_variants SET stock_quantity=0 WHERE id=md5('full-100')::uuid;
DO $$ BEGIN
  BEGIN
    PERFORM private.refresh_brilstash_full('20000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'accepted stale stock';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF EXISTS (SELECT FROM private.brilstash_full_refreshes WHERE checked_at>now()-interval '25 hours')
  THEN RAISE EXCEPTION 'failed refresh renewed receipt'; END IF;
END $$;
ROLLBACK TO hourly;
RELEASE SAVEPOINT hourly;
