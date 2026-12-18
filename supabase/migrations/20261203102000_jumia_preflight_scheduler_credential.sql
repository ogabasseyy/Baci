-- Source-only scheduler credential release. No public caller, signer, schedule,
-- provider operation, or permission to enable the hosted capability.
BEGIN;

CREATE ROLE jumia_preflight_credential_reader NOLOGIN NOINHERIT;
GRANT jumia_preflight_credential_reader TO authenticator WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO jumia_preflight_credential_reader;

-- One committed release per DB-owned ticket or worker lease, and per signed
-- JTI. Keep only random identifiers. No client grants or expiry-based replay.
CREATE TABLE jumia_pf.scheduler_credential_read (
  context text COLLATE "C" NOT NULL CHECK (context IN ('observation','claim')),
  target uuid NOT NULL,
  jti uuid NOT NULL UNIQUE,
  PRIMARY KEY (context,target)
);
ALTER TABLE jumia_pf.scheduler_credential_read ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE jumia_pf.scheduler_credential_read FROM PUBLIC, anon, authenticated, service_role,
  authenticator, jumia_preflight_worker, jumia_quota_reserver, jumia_credential_loader,
  jumia_preflight_proof_writer, jumia_preflight_credential_reader;

CREATE FUNCTION jumia_pf.scheduler_credential_claims() RETURNS jsonb
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  c jsonb; h jsonb; t numeric:=extract(epoch FROM pg_catalog.clock_timestamp());
  uuid_pattern constant text:='^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
BEGIN
  -- PostgREST must run POST in a commit-only read/write transaction. Do not
  -- disclose when a request asks for an override, even when the host ignores it.
  IF session_user<>'authenticator' OR pg_catalog.current_setting('role')<>'jumia_preflight_credential_reader'
    OR pg_catalog.current_setting('transaction_isolation')<>'read committed'
    OR pg_catalog.current_setting('transaction_read_only')<>'off'
    OR pg_catalog.current_setting('request.method',true) COLLATE "C" IS DISTINCT FROM 'POST'
  THEN RETURN NULL; END IF;
  h:=COALESCE(NULLIF(pg_catalog.current_setting('request.headers',true),'')::jsonb,'{}'::jsonb);
  IF pg_catalog.jsonb_typeof(h) IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM pg_catalog.jsonb_each(h) AS header(key,value)
    WHERE pg_catalog.lower(header.key COLLATE "C")='prefer' AND (
      pg_catalog.jsonb_typeof(header.value) IS DISTINCT FROM 'string'
      OR pg_catalog.lower((header.value #>> '{}') COLLATE "C") ~ '(^|[^[:alnum:]_])tx([^[:alnum:]_]|$)'
    )) THEN RETURN NULL; END IF;

  c:=pg_catalog.current_setting('request.jwt.claims',true)::jsonb;
  IF (pg_catalog.jsonb_typeof(c)='object'
    AND (c->>'role') COLLATE "C"='jumia_preflight_credential_reader'
    AND (c->>'aud') COLLATE "C"='jumia-preflight-credential'
    AND (c->>'jumia_credential_read_environment') COLLATE "C" IN ('production','staging')
    AND (c->>'jumia_credential_read_target') COLLATE "C" ~ uuid_pattern
    AND (c->>'jti') COLLATE "C" ~ uuid_pattern
    AND pg_catalog.jsonb_typeof(c->'jumia_credential_read_grant_revision')='string'
    AND (c->>'jumia_credential_read_grant_revision') COLLATE "C" ~ '^[1-9][0-9]{0,18}$'
    AND ((c->>'jumia_credential_read_context') COLLATE "C"='observation' AND NOT (c ? 'jumia_credential_read_epoch')
      OR (c->>'jumia_credential_read_context') COLLATE "C"='claim'
        AND (c->>'jumia_credential_read_epoch') COLLATE "C" ~ uuid_pattern)
    AND pg_catalog.jsonb_typeof(c->'iat')='number' AND pg_catalog.jsonb_typeof(c->'exp')='number'
    AND (c->>'iat') COLLATE "C" ~ '^[1-9][0-9]{0,10}$' AND (c->>'exp') COLLATE "C" ~ '^[1-9][0-9]{0,10}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t
    AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15) IS TRUE THEN RETURN c; END IF;
  RETURN NULL;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_pf.scheduler_observation_credential_scope(p_observation_id uuid,p_env text,p_revision bigint)
RETURNS TABLE(merchant_id uuid, authorization_id uuid, token_expiry timestamptz, scope_expiry timestamptz)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE o jumia_pf.shops_observation%ROWTYPE; evidence record; d jumia_pf.destination%ROWTYPE; t timestamptz;
BEGIN
  -- Locate without holding a ticket lock, then take the canonical integration,
  -- batch, grant, epoch, destination and source locks before locking the ticket.
  SELECT * INTO o FROM jumia_pf.shops_observation WHERE id=p_observation_id AND environment=p_env
    AND state='pending' AND expires_at>pg_catalog.clock_timestamp();
  IF NOT FOUND OR o.grant_revision<>p_revision THEN RETURN; END IF;
  SELECT * INTO evidence FROM jumia_pf.lock_observation_scope(o.kind,p_env,o.target_id);
  IF NOT FOUND THEN RETURN; END IF;
  SELECT x.* INTO o FROM jumia_pf.shops_observation x WHERE x.id=p_observation_id AND x.environment=p_env
    AND x.state='pending' AND x.kind=o.kind AND x.target_id=o.target_id FOR SHARE NOWAIT;
  IF NOT FOUND OR o.scope IS DISTINCT FROM evidence.scope OR o.grant_revision<>p_revision
    OR evidence.grant_revision<>p_revision OR o.integration_id IS DISTINCT FROM (evidence.scope->>'integrationId')::uuid
    OR o.authorization_id IS DISTINCT FROM (evidence.scope->>'authorizationId')::uuid THEN RETURN; END IF;

  t:=pg_catalog.clock_timestamp();
  IF t<o.opened_at OR t>=LEAST(o.expires_at,evidence.grant_expiry) THEN RETURN; END IF;
  IF o.kind='accepted-proof' THEN
    IF NOT pg_catalog.isfinite(evidence.accepted_at) OR o.opened_at<evidence.accepted_at THEN RETURN; END IF;
    SELECT * INTO d FROM jumia_pf.destination WHERE batch_id=o.target_id;
    IF FOUND THEN
      IF d.proof_receipt_id IS DISTINCT FROM o.predecessor_id OR d.proof_expires_at IS DISTINCT FROM o.predecessor_expiry
        OR o.opened_at<d.proof_expires_at OR jumia_pf.missed_first_acquisition(d,evidence.scope,t) IS NOT TRUE THEN RETURN; END IF;
    ELSIF o.predecessor_id IS NOT NULL THEN RETURN;
    END IF;
  END IF;
  RETURN QUERY SELECT (o.scope->>'merchantId')::uuid,o.authorization_id,evidence.grant_expiry,o.expires_at;
END $$;

CREATE FUNCTION jumia_pf.scheduler_claim_credential_scope(
  p_claim jsonb,p_env text,p_claim_token uuid,p_epoch uuid,p_revision bigint,p_opened_at timestamptz)
RETURNS TABLE(merchant_id uuid, authorization_id uuid, token_expiry timestamptz, scope_expiry timestamptz)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  item_key uuid; batch_key uuid; grant_id uuid; b record; lease timestamptz;
  receipt_id uuid; receipt_expiry timestamptz; receipt_scope jsonb; observed_at timestamptz;
  deadline timestamptz; seller_identity text; started_at timestamptz; due_at timestamptz; checked_at timestamptz;
  item_count bigint; source_digest text;
BEGIN
  IF pg_catalog.jsonb_typeof(p_claim) IS DISTINCT FROM 'object' OR pg_catalog.octet_length(p_claim::text)>524288
    OR ((p_claim->>'itemId') COLLATE "C" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') IS NOT TRUE
    OR (p_claim->>'environment') COLLATE "C" IS DISTINCT FROM p_env
    OR (p_claim->>'claimToken') COLLATE "C" IS DISTINCT FROM p_claim_token::text THEN RETURN; END IF;
  item_key:=(p_claim->>'itemId')::uuid;

  -- Keep the relative lock order and immutable accepted proof checks of
  -- 20261203100000. That public metadata RPC and its role are not extended.
  -- The item ID is a locator, never authority independent of the live token.
  SELECT x.id,m.jumia_authorization_id INTO batch_key,grant_id
    FROM public.jumia_product_export_batch_items i
    JOIN public.jumia_product_export_batches x ON x.id=i.batch_id AND x.merchant_id=i.merchant_id
    JOIN public.marketplace_integrations m ON m.id=x.integration_id AND m.merchant_id=x.merchant_id
    WHERE i.id=item_key AND i.preflight_claim_token=p_claim_token AND i.preflight_claim_deadline>p_opened_at
      AND i.duplicate_check_status='checking' AND m.platform='jumia' AND m.is_active
      AND m.connection_method='self_authorization' AND m.country_code COLLATE "C"='NG'
      AND m.shop_id COLLATE "C"=x.jumia_shop_id AND m.marketplace_key COLLATE "C"=x.business_client_code
    FOR SHARE OF m NOWAIT;
  IF NOT FOUND OR grant_id IS NULL THEN RETURN; END IF;
  SELECT x.merchant_id,x.integration_id,x.jumia_shop_id,x.business_client_code,x.country_code,
    x.created_at,x.request_fingerprint,x.total_items INTO b
    FROM public.jumia_product_export_batches x WHERE x.id=batch_key AND x.status='preflight'
      AND x.country_code COLLATE "C"='NG' AND x.total_items BETWEEN 1 AND 2000 FOR UPDATE NOWAIT;
  IF NOT FOUND OR NOT pg_catalog.isfinite(b.created_at) OR b.created_at>p_opened_at THEN RETURN; END IF;
  IF EXISTS (SELECT FROM public.jumia_product_export_batch_feeds x WHERE x.batch_id=batch_key) THEN RETURN; END IF;
  SELECT a.token_expires_at INTO lease FROM public.jumia_authorizations a
    WHERE a.id=grant_id AND a.merchant_id=b.merchant_id AND a.rotation_version=p_revision FOR SHARE NOWAIT;
  IF NOT FOUND OR (pg_catalog.isfinite(lease) AND lease>p_opened_at) IS NOT TRUE THEN RETURN; END IF;

  PERFORM 1 FROM jumia_pf.batch_connection_epoch x JOIN jumia_pf.connection_epoch e ON e.epoch_id=x.epoch_id
    WHERE x.batch_id=batch_key AND e.epoch_id=p_epoch AND NOT e.invalidated AND e.environment=p_env
      AND e.integration_id=b.integration_id AND e.merchant_id=b.merchant_id AND e.authorization_id=grant_id
      AND e.established_at<=b.created_at AND e.shop_id=b.jumia_shop_id AND e.business_client_code=b.business_client_code
      AND e.country_code=b.country_code FOR SHARE OF e NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT d.proof_receipt_id,d.proof_expires_at INTO receipt_id,receipt_expiry FROM jumia_pf.destination d
    WHERE d.batch_id=batch_key AND d.acquired AND NOT d.invalidated AND d.environment=p_env
      AND d.authorization_id=grant_id FOR SHARE NOWAIT;
  IF NOT FOUND OR receipt_id IS NULL THEN RETURN; END IF;
  SELECT pr.scope,pr.observed_at INTO receipt_scope,observed_at FROM jumia_pf.proof_receipt pr
    WHERE pr.id=receipt_id AND pr.purpose='exact-shop-duplicate-preflight' AND pr.expires_at=receipt_expiry
      AND pr.observed_at>=b.created_at FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.merchants WHERE id=b.merchant_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT i.seller_sku,i.preflight_claim_deadline INTO seller_identity,deadline
    FROM public.jumia_product_export_batch_items i WHERE i.id=item_key AND i.batch_id=batch_key AND i.merchant_id=b.merchant_id
      AND i.submission_status='queued' AND i.batch_feed_id IS NULL AND i.duplicate_check_status='checking'
      AND i.preflight_claim_token=p_claim_token AND i.preflight_claim_generation>0 FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT r.started,r.due INTO started_at,due_at FROM jumia_pf.reservation r
    WHERE r.item_id=item_key AND r.batch_id=batch_key AND r.merchant_id=b.merchant_id AND r.environment=p_env
      AND r.shop=b.jumia_shop_id AND r.sku=seller_identity AND r.completed IS NULL FOR SHARE NOWAIT;
  IF NOT FOUND OR jumia_pf.snapshot(item_key) IS DISTINCT FROM p_claim THEN RETURN; END IF;

  SELECT pg_catalog.count(*),pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_array(i.id,i.source_product_id,i.source_variant_id,i.source_version,i.parent_sku,i.seller_sku,
    i.jumia_category_code) ORDER BY i.id)::text,'UTF8')),'hex') INTO item_count,source_digest
    FROM (SELECT x.id,x.source_product_id,x.source_variant_id,x.source_version,x.parent_sku,x.seller_sku,x.jumia_category_code
      FROM public.jumia_product_export_batch_items x WHERE x.batch_id=batch_key LIMIT 2001) i;
  IF item_count<>b.total_items OR receipt_scope IS DISTINCT FROM pg_catalog.jsonb_build_object(
    'batchId',batch_key,'merchantId',b.merchant_id,'integrationId',b.integration_id,'authorizationId',grant_id,'epochId',p_epoch,
    'environment',p_env,'origin',CASE p_env WHEN 'production' THEN 'https://vendor-api.jumia.com'
      WHEN 'staging' THEN 'https://vendor-api-staging.jumia.com' END,
    'shopId',b.jumia_shop_id,'businessClientCode',b.business_client_code,'countryCode',b.country_code,
    'requestFingerprint',b.request_fingerprint,'sourceDigest',source_digest) THEN RETURN; END IF;

  checked_at:=pg_catalog.clock_timestamp();
  IF checked_at<p_opened_at OR observed_at>checked_at OR (pg_catalog.isfinite(started_at)
    AND started_at<=checked_at AND started_at>checked_at-interval '48 hours' AND due_at<=checked_at
    AND pg_catalog.isfinite(deadline) AND deadline>checked_at AND lease>checked_at) IS NOT TRUE THEN RETURN; END IF;
  -- After acquisition, the old observation deadline is not the traversal's lease.
  RETURN QUERY SELECT b.merchant_id,grant_id,lease,LEAST(deadline,started_at+interval '48 hours');
END $$;

CREATE FUNCTION jumia_pf.scheduler_v2_ciphertext(p_ciphertext text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE decoded text; envelope jsonb; n integer:=pg_catalog.octet_length(p_ciphertext);
BEGIN
  -- Outer shape only: Postgres has no decryption key and cannot authenticate
  -- the envelope. The server-only consumer must authenticate v2 AAD before
  -- projecting the access token; it must never export client/refresh fields.
  IF (n BETWEEN 32 AND 32768 AND n%4<>1 AND p_ciphertext COLLATE "C" ~ '^[A-Za-z0-9_-]+$') IS NOT TRUE
  THEN RETURN false; END IF;
  decoded:=pg_catalog.convert_from(pg_catalog.decode(pg_catalog.translate(p_ciphertext,'-_','+/')
    ||pg_catalog.repeat('=',(4-n%4)%4),'base64'),'UTF8');
  -- We return the original bytes: reject ambiguous JSON before jsonb can
  -- collapse duplicate members (including escaped aliases for the same key).
  IF decoded IS NOT JSON OBJECT WITH UNIQUE KEYS THEN RETURN false; END IF;
  envelope:=decoded::jsonb;
  RETURN (pg_catalog.jsonb_typeof(envelope)='object' AND envelope->'v'='2'::jsonb
    AND envelope - ARRAY['v','iv','tag','data']='{}'::jsonb
    AND pg_catalog.jsonb_typeof(envelope->'iv')='string' AND (envelope->>'iv') COLLATE "C" ~ '^[A-Za-z0-9_-]{16}$'
    AND pg_catalog.jsonb_typeof(envelope->'tag')='string' AND (envelope->>'tag') COLLATE "C" ~ '^[A-Za-z0-9_-]{22}$'
    AND pg_catalog.jsonb_typeof(envelope->'data')='string' AND (envelope->>'data') COLLATE "C" ~ '^[A-Za-z0-9_-]+$'
    AND pg_catalog.length(envelope->>'data')%4<>1) IS TRUE;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

CREATE FUNCTION public.read_jumia_preflight_scheduler_credential(p_observation_id uuid,p_claim jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path='' SET lock_timeout='200ms' SET timezone='UTC' AS $$
DECLARE
  c jsonb; purpose text; env text; target_id uuid; jwt_id uuid; revision bigint; matched record;
  material text; key_hash text; opened_at timestamptz:=pg_catalog.clock_timestamp();
  checked_at timestamptz; finished_at timestamptz;
BEGIN
  c:=jumia_pf.scheduler_credential_claims();
  IF c IS NULL THEN RETURN NULL; END IF;
  purpose:=c->>'jumia_credential_read_context'; env:=c->>'jumia_credential_read_environment';
  target_id:=(c->>'jumia_credential_read_target')::uuid; jwt_id:=(c->>'jti')::uuid;
  revision:=(c->>'jumia_credential_read_grant_revision')::bigint;
  IF (purpose='observation' AND (p_claim IS NOT NULL OR p_observation_id IS DISTINCT FROM target_id))
    OR (purpose='claim' AND (p_observation_id IS NOT NULL OR p_claim IS NULL)) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM jumia_pf.scheduler_credential_read x WHERE (x.context=purpose AND x.target=target_id) OR x.jti=jwt_id)
  THEN RETURN NULL; END IF;

  IF purpose='observation' THEN
    SELECT * INTO matched FROM jumia_pf.scheduler_observation_credential_scope(p_observation_id,env,revision);
  ELSE
    SELECT * INTO matched FROM jumia_pf.scheduler_claim_credential_scope(
      p_claim,env,target_id,(c->>'jumia_credential_read_epoch')::uuid,revision,opened_at);
  END IF;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  checked_at:=pg_catalog.clock_timestamp();
  IF checked_at<opened_at OR checked_at>=LEAST(matched.token_expiry,matched.scope_expiry)
    OR private.merchant_has_marketplace_sync_v1(matched.merchant_id,checked_at) IS NOT TRUE
    OR jumia_pf.scheduler_credential_claims() IS DISTINCT FROM c THEN RAISE lock_not_available; END IF;

  INSERT INTO jumia_pf.scheduler_credential_read(context,target,jti) VALUES(purpose,target_id,jwt_id)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  -- Only now project the single stored ciphertext, under the same grant
  -- lock held by scope validation. No refresh or credential-lifecycle RPC.
  SELECT a.credential_ciphertext,a.client_key_hash INTO material,key_hash FROM public.jumia_authorizations a
    WHERE a.id=matched.authorization_id AND a.merchant_id=matched.merchant_id AND a.rotation_version=revision
      AND a.token_expires_at=matched.token_expiry;
  IF NOT FOUND OR (key_hash COLLATE "C" ~ '^[a-f0-9]{64}$') IS NOT TRUE
    OR NOT jumia_pf.scheduler_v2_ciphertext(material) THEN RAISE lock_not_available; END IF;

  -- A conflicting receipt insert or envelope validation can consume time.
  -- Denial rolls back the private spend as well as releasing row locks.
  finished_at:=pg_catalog.clock_timestamp();
  IF finished_at<checked_at OR finished_at>=LEAST(matched.token_expiry,matched.scope_expiry)
    OR private.merchant_has_marketplace_sync_v1(matched.merchant_id,finished_at) IS NOT TRUE
    OR jumia_pf.scheduler_credential_claims() IS DISTINCT FROM c THEN RAISE lock_not_available; END IF;
  RETURN pg_catalog.jsonb_build_object('credentialCiphertext',material,'merchantId',matched.merchant_id,
    'clientKeyHash',key_hash,'tokenExpiresAt',matched.token_expiry,'scopeExpiresAt',matched.scope_expiry);
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION jumia_pf.scheduler_credential_claims(),
  jumia_pf.scheduler_observation_credential_scope(uuid,text,bigint),
  jumia_pf.scheduler_claim_credential_scope(jsonb,text,uuid,uuid,bigint,timestamptz),
  jumia_pf.scheduler_v2_ciphertext(text),public.read_jumia_preflight_scheduler_credential(uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role, authenticator, jumia_preflight_worker,
    jumia_quota_reserver, jumia_credential_loader, jumia_preflight_proof_writer, jumia_preflight_credential_reader;
GRANT EXECUTE ON FUNCTION public.read_jumia_preflight_scheduler_credential(uuid,jsonb) TO jumia_preflight_credential_reader;

COMMIT;
