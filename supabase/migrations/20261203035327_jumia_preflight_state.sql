-- No attestation writer in R3. A future trusted verifier must prove the
-- environment and grant for the immutable batch destination at acceptance.
-- Never infer either from a worker parameter or backfill historical batches.
CREATE ROLE jumia_preflight_worker NOLOGIN NOINHERIT;
GRANT jumia_preflight_worker TO authenticator WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO jumia_preflight_worker;
CREATE SCHEMA jumia_pf;
REVOKE ALL ON SCHEMA jumia_pf FROM PUBLIC, anon, authenticated, service_role,
  authenticator, jumia_preflight_worker, jumia_quota_reserver, jumia_credential_loader;

CREATE TABLE jumia_pf.destination (
  batch_id uuid PRIMARY KEY REFERENCES public.jumia_product_export_batches ON DELETE RESTRICT,
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  authorization_id uuid NOT NULL,
  invalidated boolean NOT NULL DEFAULT false,
  acquired boolean NOT NULL DEFAULT false
);
CREATE INDEX jumia_pf_authorization ON jumia_pf.destination(authorization_id) WHERE NOT invalidated;
-- A later verifier may insert newly proven scopes, never recycle an old one.
CREATE FUNCTION jumia_pf.freeze_destination() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='DELETE' OR (NEW.batch_id,NEW.environment,NEW.authorization_id)
    IS DISTINCT FROM (OLD.batch_id,OLD.environment,OLD.authorization_id)
    OR (OLD.invalidated AND NOT NEW.invalidated) OR (OLD.acquired AND NOT NEW.acquired) THEN
    RAISE EXCEPTION 'Immutable Jumia preflight destination';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER freeze_destination BEFORE UPDATE OR DELETE ON jumia_pf.destination
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.freeze_destination();
ALTER TABLE public.jumia_product_export_batch_items
  ADD CONSTRAINT jumia_pf_owner UNIQUE(id,batch_id,merchant_id,seller_sku);
CREATE TABLE jumia_pf.reservation (
  environment text COLLATE "C" NOT NULL,
  shop text COLLATE "C" NOT NULL,
  sku text COLLATE "C" NOT NULL,
  item_id uuid UNIQUE NOT NULL,
  batch_id uuid NOT NULL REFERENCES jumia_pf.destination ON DELETE RESTRICT,
  merchant_id uuid NOT NULL,
  PRIMARY KEY(environment,shop,sku),
  FOREIGN KEY(item_id,batch_id,merchant_id,sku)
    REFERENCES public.jumia_product_export_batch_items(id,batch_id,merchant_id,seller_sku) ON DELETE RESTRICT,
  binding uuid NOT NULL DEFAULT gen_random_uuid(),
  tokens text[] COLLATE "C" NOT NULL DEFAULT '{}' CHECK (cardinality(tokens)<32),
  due timestamptz NOT NULL DEFAULT '-infinity',
  started timestamptz,
  failures integer NOT NULL DEFAULT 0,
  resets integer NOT NULL DEFAULT 0,
  completed timestamptz
);
CREATE INDEX jumia_pf_batch ON jumia_pf.reservation(batch_id);
ALTER TABLE jumia_pf.destination ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_pf.reservation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_pf FROM PUBLIC, anon, authenticated,
  service_role, authenticator, jumia_preflight_worker, jumia_quota_reserver, jumia_credential_loader;

-- Same-ID reconnect cannot be distinguished reliably from refresh today.
-- Invalidate permanently on either. Never delete or restamp old proof.
CREATE FUNCTION jumia_pf.invalidate() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='jumia_authorizations' THEN
    UPDATE jumia_pf.destination SET invalidated=true
      WHERE authorization_id=OLD.id AND NOT invalidated;
  ELSE
    UPDATE jumia_pf.destination d SET invalidated=true
      FROM public.jumia_product_export_batches b
      WHERE b.id=d.batch_id AND b.integration_id=OLD.id AND NOT d.invalidated;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER invalidate_preflight_grant AFTER UPDATE OR DELETE ON public.jumia_authorizations
  FOR EACH ROW EXECUTE FUNCTION jumia_pf.invalidate();
CREATE TRIGGER invalidate_preflight_destination AFTER UPDATE OF jumia_authorization_id,
  connection_method,shop_id,marketplace_key,country_code,is_active ON public.marketplace_integrations
  FOR EACH ROW WHEN ((OLD.jumia_authorization_id,OLD.connection_method,OLD.shop_id,
    OLD.marketplace_key,OLD.country_code,OLD.is_active) IS DISTINCT FROM
    (NEW.jumia_authorization_id,NEW.connection_method,NEW.shop_id,
    NEW.marketplace_key,NEW.country_code,NEW.is_active))
  EXECUTE FUNCTION jumia_pf.invalidate();

CREATE FUNCTION jumia_pf.allowed() RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c jsonb; t numeric := extract(epoch FROM clock_timestamp());
BEGIN
  c:=current_setting('request.jwt.claims',true)::jsonb;
  RETURN (current_setting('role')='jumia_preflight_worker'
    AND c->>'role'='jumia_preflight_worker'
    AND c->>'jumia_preflight_context'='server-duplicate-preflight'
    AND c->>'jti' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
    AND jsonb_typeof(c->'iat')='number' AND jsonb_typeof(c->'exp')='number'
    AND c->>'iat' ~ '^[0-9]{1,11}$' AND c->>'exp' ~ '^[0-9]{1,11}$'
    AND (c->>'iat')::numeric<=t AND (c->>'exp')::numeric>t
    AND (c->>'exp')::numeric-(c->>'iat')::numeric<=15) IS TRUE;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

CREATE FUNCTION jumia_pf.snapshot(p_item uuid) RETURNS jsonb LANGUAGE sql STABLE
SET search_path='' SET timezone='UTC' AS $$
  SELECT jsonb_build_object('merchantId',i.merchant_id,'integrationId',b.integration_id,
    'authorizationId',d.authorization_id,'batchId',b.id,'itemId',i.id,
    'environment',d.environment,'businessClientCode',b.business_client_code,
    'claimToken',i.preflight_claim_token,'generation',i.preflight_claim_generation,
    'deadline',i.preflight_claim_deadline,'checkpoint',jsonb_build_object(
      'scope',jsonb_build_object('bindingId',r.binding,'shopId',r.shop,'sellerSku',r.sku),
      'pageCap',32,'successfulPages',cardinality(r.tokens),
      'expectedCursor',r.tokens[cardinality(r.tokens)],'tokenHistory',r.tokens))
  FROM public.jumia_product_export_batch_items i
  JOIN public.jumia_product_export_batches b ON b.id=i.batch_id
  JOIN jumia_pf.destination d ON d.batch_id=b.id
  JOIN jumia_pf.reservation r ON r.item_id=i.id WHERE i.id=p_item
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_pf FROM PUBLIC,anon,authenticated,service_role,
  authenticator,jumia_preflight_worker,jumia_quota_reserver,jumia_credential_loader;
