\ir legacy-stock.inc.sql
SAVEPOINT automatic;
CREATE OR REPLACE FUNCTION private.brilstash_source_fingerprint(p_installation uuid)
RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$ SELECT repeat('d',64) $$;
CREATE OR REPLACE FUNCTION private.brilstash_window_open() RETURNS boolean LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT current_setting('fixture.publish_window')='open'
$$;
SET LOCAL fixture.publish_window='closed';
INSERT INTO private.brilstash_drain_policies VALUES('30000000-0000-4000-8000-000000000003',5100,180,NULL,'fixture')
ON CONFLICT(installation_id) DO UPDATE SET partner_drain_seconds=5100;
INSERT INTO private.brilstash_rotation(installation_id,root,current_digest,quiet_until)
SELECT installation_id,digest,digest,now()+interval '1 hour' FROM private.brilstash_full_releases WHERE revoked_at IS NULL;
DO $$ BEGIN
 IF NOT (SELECT downloaded FROM private.brilstash_rotation) THEN RAISE EXCEPTION 'unprotected opt in'; END IF;
 IF fixture.full_page(1,repeat('e',64)||':'||repeat('f',64))->>'status' IS DISTINCT FROM 'invalid_query'
    OR EXISTS(SELECT FROM private.brilstash_rotation WHERE quiet_until<>now()+interval '1 hour') THEN RAISE EXCEPTION 'stale lease'; END IF;
 IF fixture.full_page(2)->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'opt-in interrupted pull'; END IF;
 IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'first start'; END IF;
 IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'ok' OR fixture.full_page(2)->>'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'lease'; END IF;
END $$;
CREATE FUNCTION fixture.expire_on_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('fixture.expire',true)='yes' THEN
   UPDATE private.brilstash_credentials SET expires_at=clock_timestamp()
   WHERE id=(SELECT credential_id FROM private.brilstash_full_releases WHERE id=NEW.release_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER expire_on_receipt AFTER INSERT OR UPDATE ON private.brilstash_full_refreshes
FOR EACH ROW EXECUTE FUNCTION fixture.expire_on_receipt();
DO $$
DECLARE same_stage text;
BEGIN
 SELECT jsonb_build_object('installationId',installation_id,'merchantId','20000000-0000-4000-8000-000000000001',
 'pilotDigest',pilot_digest,'sourceTime',statement_timestamp(),'identities',identities,'products',products)::text
 INTO STRICT same_stage FROM private.brilstash_full_releases WHERE revoked_at IS NULL;
 BEGIN
   PERFORM set_config('fixture.expire','yes',true);
   PERFORM private.rotate_brilstash(same_stage,repeat('e',64),'unused',repeat('d',64));
   RAISE EXCEPTION 'expired renewal succeeded';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM <> 'BrilStash release was not refreshed' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT FROM private.brilstash_full_refreshes) THEN RAISE EXCEPTION 'expired renewal recorded'; END IF;
 IF private.rotate_brilstash(same_stage,repeat('e',64),'unused',repeat('d',64)) IS DISTINCT FROM 'unchanged'
 THEN RAISE EXCEPTION 'missing unchanged receipt'; END IF;
END $$;
DO $$
DECLARE raw text;
DECLARE h text;
BEGIN
 SELECT jsonb_build_object('installationId',installation_id,'merchantId','20000000-0000-4000-8000-000000000001',
 'pilotDigest',pilot_digest,'sourceTime',statement_timestamp(),'rejected','[]'::jsonb,'digest',repeat('c',64),
 'identities',identities-fixture.full_id(2),
 'products',(SELECT jsonb_agg(CASE WHEN item->>'external_id'=fixture.full_id(1) THEN jsonb_set(item,'{stock_quantity}','0') ELSE item END ORDER BY n) FROM jsonb_array_elements(products) WITH ORDINALITY x(item,n)
 WHERE item->>'external_id'<>fixture.full_id(2)))::text INTO STRICT raw FROM private.brilstash_full_releases WHERE revoked_at IS NULL;
 h:=encode(sha256(convert_to(raw,'UTF8')),'hex');
 IF private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64))<>'deferred' THEN RAISE EXCEPTION 'rotated mid pull'; END IF;
 UPDATE private.brilstash_rotation SET downloaded=false,quiet_until=clock_timestamp()-interval '5 minutes';
 PERFORM set_config('fixture.publish_window','open',true);
 IF private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64))<>'deferred' THEN RAISE EXCEPTION 'ignored drain'; END IF;
 PERFORM set_config('fixture.publish_window','closed',true);
 UPDATE private.brilstash_rotation SET quiet_until=clock_timestamp()-interval '2 hours';
 IF private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64))<>'deferred' THEN RAISE EXCEPTION 'blackout'; END IF;
 PERFORM set_config('fixture.publish_window','open',true);
 UPDATE private.brilstash_rotation SET downloaded=true;
 IF private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64))<>'deferred' THEN RAISE EXCEPTION 'overlap'; END IF;
 UPDATE private.brilstash_rotation SET quiet_until=clock_timestamp()-interval '5 hours';
   BEGIN
     PERFORM private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64));
     RAISE EXCEPTION 'removed a live offer';
   EXCEPTION WHEN raise_exception THEN
     IF SQLERRM <> 'BrilStash validation failed' THEN RAISE; END IF; END;
   BEGIN
     PERFORM private.rotate_brilstash((raw::jsonb || jsonb_build_object('identities',
       (SELECT identities FROM private.brilstash_full_releases WHERE revoked_at IS NULL)))::text,repeat('e',64),h,repeat('d',64));
     RAISE EXCEPTION 'accepted orphan identity';
   EXCEPTION WHEN check_violation THEN NULL; END;
   UPDATE public.product_offers SET price=200000 WHERE id=md5('full-2')::uuid;
   BEGIN
     PERFORM private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64));
     RAISE EXCEPTION 'stale zero stock';
   EXCEPTION WHEN raise_exception THEN
     IF SQLERRM <> 'BrilStash validation failed' THEN RAISE; END IF; END;
   UPDATE public.product_variants SET stock_quantity=0 WHERE id=md5('full-1')::uuid;
   BEGIN
     UPDATE private.brilstash_credentials SET revoked_at=clock_timestamp() WHERE installation_id='30000000-0000-4000-8000-000000000003';
     PERFORM private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64));
     RAISE EXCEPTION 'published with revoked credential';
   EXCEPTION WHEN check_violation THEN NULL; END;
   BEGIN
     PERFORM private.rotate_brilstash(raw,repeat('e',64),repeat('0',64),repeat('d',64));
     RAISE EXCEPTION 'accepted bad checksum';
   EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
   BEGIN
     PERFORM private.rotate_brilstash(raw,repeat('e',64),h,repeat('f',64));
     RAISE EXCEPTION 'accepted stale source';
   EXCEPTION WHEN raise_exception THEN
     IF SQLERRM <> 'BrilStash validation failed' THEN RAISE; END IF; END;
   IF private.rotate_brilstash(raw,repeat('e',64),h,repeat('d',64))<>'published' THEN RAISE EXCEPTION 'publication'; END IF;
   IF fixture.full_page(2)->>'status' IS DISTINCT FROM 'unavailable'
      OR fixture.full_page(1)#>>'{snapshot,totalCount}' IS DISTINCT FROM '106'
      OR fixture.full_page(2)#>>'{snapshot,payloadDigest}' IS DISTINCT FROM repeat('c',64)
   THEN RAISE EXCEPTION 'successor'; END IF;
   UPDATE public.product_variants SET stock_quantity=5 WHERE id=md5('full-1')::uuid;   IF fixture.full_page(1)->>'status' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'served stale zero'; END IF;
END $$;
ROLLBACK TO automatic;
