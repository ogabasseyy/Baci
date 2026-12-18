-- No release is seeded. Only the database operator can install a reviewed file.
CREATE TABLE private.brilstash_full_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL,
  pilot_generation_id uuid NOT NULL,
  credential_id uuid NOT NULL,
  serving_revision bigint NOT NULL,
  credential_revision bigint NOT NULL,
  catalogue_revision bigint NOT NULL,
  pilot_digest text NOT NULL,
  digest text UNIQUE NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  file_hash text NOT NULL,
  readiness_ref text NOT NULL CHECK (length(btrim(readiness_ref)) BETWEEN 1 AND 200),
  released_by name NOT NULL DEFAULT session_user,
  released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source_time timestamptz NOT NULL,
  products jsonb NOT NULL CHECK (jsonb_array_length(products) > 7),
  revoked_at timestamptz,
  FOREIGN KEY (installation_id,pilot_generation_id) REFERENCES private.brilstash_generations(installation_id,id)
);
CREATE INDEX brilstash_full_pilot ON private.brilstash_full_releases(installation_id,pilot_generation_id);
CREATE UNIQUE INDEX brilstash_full_active ON private.brilstash_full_releases(installation_id) WHERE revoked_at IS NULL;
ALTER TABLE private.brilstash_full_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.brilstash_full_releases FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.brilstash_full_releases TO baci_brilstash_reader;
CREATE POLICY full_reader ON private.brilstash_full_releases FOR SELECT TO baci_brilstash_reader USING (true);
GRANT SELECT (merchant_id,serving_revision,credential_revision,intended_credential_id,catalogue_revision)
  ON private.brilstash_installations TO baci_brilstash_reader;

CREATE FUNCTION private.protect_brilstash_full() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP <> 'UPDATE' OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
    OR (to_jsonb(NEW) - 'revoked_at') IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at')
  THEN RAISE EXCEPTION 'immutable BrilStash release'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.protect_brilstash_full() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER protect_full_release BEFORE UPDATE OR DELETE ON private.brilstash_full_releases
FOR EACH ROW EXECUTE FUNCTION private.protect_brilstash_full();

CREATE FUNCTION private.release_brilstash_full(raw_stage text, reviewed_digest text, reviewed_hash text, readiness text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE stage jsonb := raw_stage::jsonb;
DECLARE items jsonb := stage->'products';
DECLARE source_time timestamptz := (stage->>'sourceTime')::timestamptz;
DECLARE release_id uuid;
BEGIN
  IF raw_stage IS NULL OR reviewed_digest IS NULL OR stage->>'digest' IS DISTINCT FROM reviewed_digest
    OR encode(sha256(convert_to(raw_stage,'UTF8')),'hex') IS DISTINCT FROM reviewed_hash
    OR stage->'rejected' IS DISTINCT FROM '[]'::jsonb OR jsonb_typeof(items) IS DISTINCT FROM 'array'
    OR source_time IS NULL OR source_time > statement_timestamp() OR source_time <= statement_timestamp() - interval '26 hours'
    OR (SELECT count(DISTINCT item->>'external_id') FROM jsonb_array_elements(items) item) <> jsonb_array_length(items)
    OR EXISTS (SELECT FROM jsonb_array_elements(items) item WHERE
      jsonb_typeof(item->'price_naira') IS DISTINCT FROM 'number' OR (item->>'price_naira')::numeric < 250000
      OR jsonb_typeof(item->'stock_quantity') IS DISTINCT FROM 'number' OR (item->>'stock_quantity')::integer < 1
      OR length(btrim(coalesce(item->>'external_id',''))) = 0)
  THEN RAISE invalid_parameter_value USING MESSAGE = 'invalid BrilStash release'; END IF;

  INSERT INTO private.brilstash_full_releases(installation_id,pilot_generation_id,credential_id,
    serving_revision,credential_revision,catalogue_revision,pilot_digest,digest,file_hash,readiness_ref,source_time,products)
  SELECT i.id,g.id,i.intended_credential_id,i.serving_revision,i.credential_revision,i.catalogue_revision,
    g.payload_digest,reviewed_digest,reviewed_hash,readiness,source_time,items
  FROM private.brilstash_installations i JOIN private.brilstash_generations g
    ON g.installation_id=i.id AND g.id=i.active_generation_id
  WHERE i.id=(stage->>'installationId')::uuid AND i.merchant_id=(stage->>'merchantId')::uuid
    AND i.admission='open' AND i.retired_at IS NULL AND i.source_on_demand AND i.single_page_only
    AND g.payload_digest=stage->>'pilotDigest' AND jsonb_array_length(g.payload)=7
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(g.payload) pilot
      WHERE NOT EXISTS (SELECT FROM jsonb_array_elements(items) item WHERE item=pilot))
    AND private.brilstash_live_refresh(i.id,g.id) IS TRUE
  FOR UPDATE OF i RETURNING id INTO release_id;
  IF release_id IS NULL THEN RAISE EXCEPTION 'BrilStash pilot mismatch'; END IF;
  RETURN release_id;
END $$;
REVOKE ALL ON FUNCTION private.release_brilstash_full(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.read_brilstash_full_page(p_bearer text,p_page integer,p_limit integer,p_min_price numeric,p_digest text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE pilot jsonb := public.read_brilstash_page(p_bearer,1,100,250000);
DECLARE snapshot private.brilstash_full_releases%ROWTYPE;
DECLARE total integer;
DECLARE start_at bigint;
BEGIN
  IF pilot->>'status' IS DISTINCT FROM 'ok' THEN RETURN pilot; END IF;
  IF p_bearer ~ '^verify_[0-9a-f]{64}$' THEN RETURN '{"status":"unauthorized"}'::jsonb; END IF;
  IF p_page IS NULL OR p_page < 1 OR p_limit IS DISTINCT FROM 100 OR p_min_price IS DISTINCT FROM 250000
  THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
  SELECT r.* INTO snapshot FROM private.brilstash_full_releases r
  JOIN private.brilstash_installations i ON i.id=r.installation_id
    AND i.active_generation_id=r.pilot_generation_id AND i.intended_credential_id=r.credential_id
    AND i.serving_revision=r.serving_revision AND i.credential_revision=r.credential_revision
    AND i.catalogue_revision=r.catalogue_revision AND i.admission='open' AND i.retired_at IS NULL
  WHERE r.digest=p_digest AND r.revoked_at IS NULL AND r.pilot_digest=pilot->>'payloadDigest'
    AND r.pilot_generation_id=(pilot->>'generationId')::uuid AND r.credential_id=(pilot->>'credentialId')::uuid
    AND r.source_time <= statement_timestamp() AND r.source_time > statement_timestamp() - interval '26 hours';
  IF NOT FOUND THEN RETURN '{"status":"unavailable"}'::jsonb; END IF;
  total := jsonb_array_length(snapshot.products);
  start_at := (p_page::bigint - 1)*100;
  IF start_at >= total THEN RETURN '{"status":"invalid_query"}'::jsonb; END IF;
  RETURN jsonb_build_object('status','ok','generationId',snapshot.id,'credentialId',snapshot.credential_id,
    'payloadDigest',snapshot.digest,'totalCount',total,'totalPages',(total+99)/100,
    'products',(SELECT jsonb_agg(item ORDER BY ord) FROM jsonb_array_elements(snapshot.products)
      WITH ORDINALITY AS rows(item,ord) WHERE ord > start_at AND ord <= start_at+100));
END $$;
GRANT CREATE ON SCHEMA public TO baci_brilstash_reader;
ALTER FUNCTION public.read_brilstash_full_page(text,integer,integer,numeric,text) OWNER TO baci_brilstash_reader;
REVOKE CREATE ON SCHEMA public FROM baci_brilstash_reader;
REVOKE ALL ON FUNCTION public.read_brilstash_full_page(text,integer,integer,numeric,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.read_brilstash_full_page(text,integer,integer,numeric,text) TO anon;
