CREATE OR REPLACE FUNCTION public.read_brilstash_full_page(p_bearer text,p_page integer,p_limit integer,p_min_price numeric,p_digest text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE pilot jsonb := public.read_brilstash_page(p_bearer,1,100,250000);
DECLARE snapshot private.brilstash_full_releases%ROWTYPE;
DECLARE total integer;
DECLARE start_at bigint;
BEGIN
  IF pilot->>'status' IS DISTINCT FROM 'ok' THEN RETURN pilot; END IF;
  -- Internal verification grants also return a credentialId. Only a registered
  -- partner credential for this bearer can authorize expanded reads.
  IF NOT EXISTS (
    SELECT FROM private.brilstash_credentials c
    WHERE c.id = (pilot->>'credentialId')::uuid
      AND c.bearer_digest = sha256(convert_to(p_bearer,'UTF8'))
      AND c.revoked_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > statement_timestamp())
  ) THEN RETURN '{"status":"unauthorized"}'::jsonb; END IF;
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
