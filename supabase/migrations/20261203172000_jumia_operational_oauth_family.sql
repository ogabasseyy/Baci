-- Dormant operational OAuth state. Only the database owner can seed exchange
-- or refresh evidence; no provider caller, signer, role grant, or legacy rewrite.
BEGIN;
CREATE SCHEMA jumia_oauth_private;
-- Keep only the opaque canonical ID after merchant/credential erasure.
CREATE TABLE jumia_oauth_private.family_fence (id uuid PRIMARY KEY);
CREATE FUNCTION jumia_oauth_private.guard_family_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN RAISE check_violation; END $$;
CREATE TRIGGER jumia_oauth_guard_family_fence BEFORE UPDATE OR DELETE OR TRUNCATE
  ON jumia_oauth_private.family_fence FOR EACH STATEMENT EXECUTE FUNCTION jumia_oauth_private.guard_family_fence();
-- A future trusted issuer must verify a fresh exchange with a canonical family
-- identifier and its complete shop scope. The digest binds already sealed
-- bytes to the evidence; it is never a credential or family identity heuristic.
CREATE TABLE jumia_oauth_private.verified_exchange (
  id uuid PRIMARY KEY,
  family_id uuid NOT NULL CHECK (family_id NOT IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  client_binding bytea NOT NULL CHECK (octet_length(client_binding)=32),
  shop_count integer NOT NULL CHECK (shop_count BETWEEN 1 AND 100),
  sealed_sha256 bytea NOT NULL CHECK (octet_length(sealed_sha256)=32),
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at)),
  expires_at timestamptz NOT NULL CHECK (expires_at>verified_at AND expires_at<=verified_at+interval '60 seconds'),
  token_expires_at timestamptz NOT NULL CHECK (isfinite(token_expires_at) AND token_expires_at>verified_at)
);
CREATE INDEX jumia_oauth_exchange_merchant_idx ON jumia_oauth_private.verified_exchange(merchant_id);
CREATE TABLE jumia_oauth_private.verified_exchange_shop (
  exchange_id uuid NOT NULL REFERENCES jumia_oauth_private.verified_exchange(id) ON DELETE CASCADE,
  integration_id uuid NOT NULL,
  shop_id uuid NOT NULL CHECK (shop_id NOT IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff')),
  invalidated boolean NOT NULL DEFAULT false,
  PRIMARY KEY (exchange_id,shop_id),
  UNIQUE (exchange_id,integration_id)
);
CREATE INDEX jumia_oauth_live_edge_integration ON jumia_oauth_private.verified_exchange_shop(integration_id) WHERE NOT invalidated;
CREATE TABLE jumia_oauth_private.family (
  id uuid PRIMARY KEY,
  -- Expired evidence is not a cleanup route for an enrolled family or its hold.
  exchange_id uuid NOT NULL UNIQUE REFERENCES jumia_oauth_private.verified_exchange(id),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  client_binding bytea NOT NULL CHECK (octet_length(client_binding)=32),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision>0),
  sealed_envelope bytea NOT NULL CHECK (octet_length(sealed_envelope) BETWEEN 32 AND 16384),
  token_expires_at timestamptz NOT NULL CHECK (isfinite(token_expires_at)),
  revision_at timestamptz NOT NULL CHECK (isfinite(revision_at) AND revision_at<token_expires_at),
  pending_claim_id uuid, -- Non-null is unknown, regardless of elapsed time.
  UNIQUE (id,merchant_id,environment)
);
CREATE INDEX jumia_oauth_family_merchant_idx ON jumia_oauth_private.family(merchant_id);
CREATE TABLE jumia_oauth_private.membership (
  integration_id uuid PRIMARY KEY,
  family_id uuid NOT NULL,
  merchant_id uuid NOT NULL,
  environment text COLLATE "C" NOT NULL,
  shop_id uuid NOT NULL,
  FOREIGN KEY (family_id,merchant_id,environment)
    REFERENCES jumia_oauth_private.family(id,merchant_id,environment) ON DELETE CASCADE,
  UNIQUE (merchant_id,environment,shop_id)
);
CREATE INDEX jumia_oauth_membership_family_idx ON jumia_oauth_private.membership(family_id,merchant_id,environment);
CREATE TABLE jumia_oauth_private.refresh_attempt (
  family_id uuid NOT NULL REFERENCES jumia_oauth_private.family(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision>0),
  claim_id uuid NOT NULL UNIQUE,
  integration_id uuid NOT NULL,
  claimed_at timestamptz NOT NULL CHECK (isfinite(claimed_at)),
  claim_until timestamptz NOT NULL CHECK (claim_until>claimed_at AND claim_until<=claimed_at+interval '30 seconds'),
  confirmed_at timestamptz CHECK (confirmed_at>=claimed_at AND confirmed_at<claim_until),
  PRIMARY KEY (family_id,revision)
);
-- A positive result from the original provider send only. Absence (including
-- rejection, malformed response, transport error or lost response) cannot
-- release the hold or give another worker permission to send.
CREATE TABLE jumia_oauth_private.verified_refresh (
  claim_id uuid PRIMARY KEY REFERENCES jumia_oauth_private.refresh_attempt(claim_id) ON DELETE CASCADE,
  sealed_sha256 bytea NOT NULL CHECK (octet_length(sealed_sha256)=32),
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at)),
  token_expires_at timestamptz NOT NULL CHECK (isfinite(token_expires_at) AND token_expires_at>verified_at)
);
-- No merchant policies: owner-only, including the permanent ID fence.
ALTER TABLE jumia_oauth_private.family_fence ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_oauth_private.verified_exchange ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_oauth_private.verified_exchange_shop ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_oauth_private.family ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_oauth_private.membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_oauth_private.refresh_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_oauth_private.verified_refresh ENABLE ROW LEVEL SECURITY;
-- The protected edge is the incarnation. A public row can never restore it
-- by presenting the same IDs/timestamps or rewriting the same credential bytes.
CREATE FUNCTION jumia_oauth_private.freeze_exchange_edge() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM 1 FROM public.marketplace_integrations WHERE id=NEW.integration_id FOR SHARE NOWAIT;
    IF NOT FOUND OR NEW.invalidated THEN RAISE foreign_key_violation; END IF;
  ELSIF TG_OP='UPDATE' THEN
    IF NOT NEW.invalidated OR (NEW.exchange_id,NEW.integration_id,NEW.shop_id)
      IS DISTINCT FROM (OLD.exchange_id,OLD.integration_id,OLD.shop_id) THEN RAISE check_violation; END IF;
  ELSE
    IF EXISTS (SELECT FROM jumia_oauth_private.verified_exchange WHERE id=OLD.exchange_id)
      AND (OLD.invalidated OR EXISTS (SELECT FROM jumia_oauth_private.family WHERE exchange_id=OLD.exchange_id))
    THEN RAISE check_violation; END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER jumia_oauth_freeze_exchange_edge BEFORE INSERT OR UPDATE OR DELETE
  ON jumia_oauth_private.verified_exchange_shop FOR EACH ROW EXECUTE FUNCTION jumia_oauth_private.freeze_exchange_edge();
-- The only privileged legacy edge can remove authority, never create/restore
-- it. No token column is read, compared, copied, or written by this trigger.
CREATE FUNCTION jumia_oauth_private.invalidate_exchange_edge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='TRUNCATE' THEN
    UPDATE jumia_oauth_private.verified_exchange_shop SET invalidated=true WHERE NOT invalidated;
  ELSE
    -- Other merchant cascades may already have deleted the parent receipt.
    UPDATE jumia_oauth_private.verified_exchange_shop s SET invalidated=true
      FROM jumia_oauth_private.verified_exchange e WHERE e.id=s.exchange_id AND s.integration_id=OLD.id AND NOT s.invalidated;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER jumia_oauth_invalidate_integration AFTER UPDATE OF id,merchant_id,platform,shop_id,connection_method,
  jumia_authorization_id,is_active,marketplace_key,country_code,access_token,refresh_token,token_expires_at
  OR DELETE ON public.marketplace_integrations FOR EACH ROW EXECUTE FUNCTION jumia_oauth_private.invalidate_exchange_edge();
CREATE TRIGGER jumia_oauth_invalidate_truncated_integrations AFTER TRUNCATE ON public.marketplace_integrations
  FOR EACH STATEMENT EXECUTE FUNCTION jumia_oauth_private.invalidate_exchange_edge();
CREATE FUNCTION jumia_oauth_private.enroll_family(
  p_exchange uuid,p_merchant uuid,p_environment text,p_binding bytea,p_envelope bytea
) RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE receipt jumia_oauth_private.verified_exchange%ROWTYPE; matched bigint;
  sampled timestamptz; finished timestamptz;
BEGIN
  IF octet_length(p_envelope) NOT BETWEEN 32 AND 16384 THEN RETURN NULL; END IF;
  -- Merchant and receipt, then sorted public integration rows, then edge
  -- locks. Legacy writers take only public integration rows before edges.
  PERFORM 1 FROM public.merchants WHERE id=p_merchant FOR NO KEY UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO receipt FROM jumia_oauth_private.verified_exchange
    WHERE id=p_exchange AND merchant_id=p_merchant AND environment=p_environment COLLATE "C"
      AND client_binding=p_binding AND sealed_sha256=sha256(p_envelope)
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*) INTO matched FROM (
    SELECT i.id FROM jumia_oauth_private.verified_exchange_shop AS s
    JOIN public.marketplace_integrations AS i ON i.id=s.integration_id
    WHERE s.exchange_id=p_exchange AND i.merchant_id=p_merchant AND i.platform='jumia'
      AND i.connection_method='oauth' AND i.jumia_authorization_id IS NULL AND i.is_active
      AND i.shop_id COLLATE "C"=s.shop_id::text
    ORDER BY i.id FOR SHARE OF i NOWAIT
  ) AS scoped;
  IF matched<>receipt.shop_count OR NOT jumia_oauth_private.lock_exchange_edges(p_exchange,receipt.shop_count)
  THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<receipt.verified_at
    OR sampled>=least(receipt.expires_at,receipt.token_expires_at) THEN RETURN NULL; END IF;
  INSERT INTO jumia_oauth_private.family_fence(id) VALUES(receipt.family_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO jumia_oauth_private.family(
    id,exchange_id,merchant_id,environment,client_binding,sealed_envelope,token_expires_at,revision_at
  ) VALUES (receipt.family_id,p_exchange,p_merchant,receipt.environment,p_binding,p_envelope,receipt.token_expires_at,sampled);
  INSERT INTO jumia_oauth_private.membership(integration_id,family_id,merchant_id,environment,shop_id)
    SELECT s.integration_id,receipt.family_id,p_merchant,receipt.environment,s.shop_id
    FROM jumia_oauth_private.verified_exchange_shop s
    WHERE s.exchange_id=p_exchange ORDER BY s.integration_id;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=least(receipt.expires_at,receipt.token_expires_at) THEN RAISE lock_not_available; END IF;
  RETURN receipt.family_id;
EXCEPTION WHEN lock_not_available OR unique_violation THEN RETURN NULL;
END $$;
-- Second statement after public row locks: at READ COMMITTED use a fresh
-- snapshot; at REPEATABLE READ locking a now-invalid edge fails closed.
CREATE FUNCTION jumia_oauth_private.lock_exchange_edges(p_exchange uuid,p_shop_count integer)
RETURNS boolean LANGUAGE sql VOLATILE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT count(*)=p_shop_count AND coalesce(bool_and(NOT invalidated),false) FROM (
    SELECT invalidated FROM jumia_oauth_private.verified_exchange_shop
    WHERE exchange_id=p_exchange ORDER BY integration_id FOR SHARE NOWAIT
  ) AS edges;
$$;
-- Lock the exact public shop, then the complete attested scope, then family.
-- Legacy replacement of any sibling may have broken the shared OAuth grant.
-- Legacy 'oauth' is commonly a *marketplace* placeholder; it is never used
-- as the shop identity or as evidence for a stock marketplace.
CREATE FUNCTION jumia_oauth_private.lock_member(
  p_family uuid,p_merchant uuid,p_environment text,p_integration uuid,p_shop uuid
) RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE exchange uuid; shop_count integer;
BEGIN
  SELECT f.exchange_id,e.shop_count INTO exchange,shop_count FROM jumia_oauth_private.membership s
    JOIN jumia_oauth_private.family f ON f.id=s.family_id
    JOIN jumia_oauth_private.verified_exchange e ON e.id=f.exchange_id
    JOIN public.marketplace_integrations i ON i.id=s.integration_id
    WHERE s.family_id=p_family AND s.merchant_id=p_merchant AND s.environment=p_environment COLLATE "C"
      AND s.integration_id=p_integration AND s.shop_id=p_shop AND i.merchant_id=p_merchant
      AND i.platform='jumia' AND i.connection_method='oauth' AND i.jumia_authorization_id IS NULL
      AND i.is_active AND i.shop_id COLLATE "C"=s.shop_id::text
    FOR SHARE OF i NOWAIT;
  RETURN FOUND AND jumia_oauth_private.lock_exchange_edges(exchange,shop_count);
EXCEPTION WHEN lock_not_available THEN RETURN false;
END $$;
CREATE FUNCTION jumia_oauth_private.read_credential(
  p_family uuid,p_merchant uuid,p_environment text,p_binding bytea,p_integration uuid,p_shop uuid,p_revision bigint
) RETURNS bytea LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE envelope bytea; rotated timestamptz; expiry timestamptz; sampled timestamptz;
BEGIN
  IF NOT jumia_oauth_private.lock_member(p_family,p_merchant,p_environment,p_integration,p_shop) THEN RETURN NULL; END IF;
  SELECT sealed_envelope,revision_at,token_expires_at INTO envelope,rotated,expiry
    FROM jumia_oauth_private.family
    WHERE id=p_family AND merchant_id=p_merchant AND environment=p_environment COLLATE "C"
      AND client_binding=p_binding AND revision=p_revision AND pending_claim_id IS NULL
    FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF sampled<rotated OR sampled>=expiry THEN RETURN NULL; END IF;
  RETURN envelope;
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
-- Obtain permission before a single future send. Consumers must see this
-- transaction commit before using the returned bytes; no commit ACK or any
-- subsequent indeterminacy is a hold, not an invitation to try again.
CREATE FUNCTION jumia_oauth_private.claim_refresh(
  p_family uuid,p_merchant uuid,p_environment text,p_binding bytea,p_integration uuid,p_shop uuid,
  p_revision bigint,p_until timestamptz
) RETURNS TABLE(claim_id uuid,claim_until timestamptz,sealed_envelope bytea)
LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE envelope bytea; rotated timestamptz; sampled timestamptz; finished timestamptz;
BEGIN
  IF NOT isfinite(p_until) OR NOT jumia_oauth_private.lock_member(p_family,p_merchant,p_environment,p_integration,p_shop) THEN
    RETURN;
  END IF;
  SELECT f.sealed_envelope,f.revision_at INTO envelope,rotated FROM jumia_oauth_private.family f
    WHERE id=p_family AND merchant_id=p_merchant AND environment=p_environment COLLATE "C"
      AND client_binding=p_binding AND revision=p_revision AND pending_claim_id IS NULL
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  sampled:=clock_timestamp();
  IF sampled<rotated OR p_until<=sampled OR p_until>sampled+interval '30 seconds' THEN RETURN; END IF;
  claim_id:=gen_random_uuid();
  claim_until:=p_until;
  sealed_envelope:=envelope;
  INSERT INTO jumia_oauth_private.refresh_attempt(family_id,revision,claim_id,integration_id,claimed_at,claim_until)
    VALUES(p_family,p_revision,claim_id,p_integration,sampled,p_until);
  -- Update the locked row as well as the audit ledger: an older MVCC snapshot
  -- must not see the family unlocked just because the attempt is a new row.
  UPDATE jumia_oauth_private.family SET pending_claim_id=claim_id WHERE id=p_family;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=p_until THEN RAISE lock_not_available; END IF;
  RETURN NEXT;
EXCEPTION WHEN lock_not_available OR unique_violation THEN RETURN;
END $$;
CREATE FUNCTION jumia_oauth_private.confirm_refresh(
  p_family uuid,p_merchant uuid,p_environment text,p_binding bytea,p_integration uuid,p_shop uuid,
  p_revision bigint,p_claim uuid,p_envelope bytea
) RETURNS bigint LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE started timestamptz; deadline timestamptz; observed timestamptz; expiry timestamptz;
  sampled timestamptz; finished timestamptz; next_revision bigint;
BEGIN
  IF p_revision>=9223372036854775807 OR octet_length(p_envelope) NOT BETWEEN 32 AND 16384
    OR NOT jumia_oauth_private.lock_member(p_family,p_merchant,p_environment,p_integration,p_shop)
  THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_oauth_private.family
    WHERE id=p_family AND merchant_id=p_merchant AND environment=p_environment COLLATE "C"
      AND client_binding=p_binding AND revision=p_revision AND pending_claim_id=p_claim
    FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT a.claimed_at,a.claim_until,r.verified_at,r.token_expires_at INTO started,deadline,observed,expiry
    FROM jumia_oauth_private.refresh_attempt a JOIN jumia_oauth_private.verified_refresh r ON r.claim_id=a.claim_id
    WHERE a.family_id=p_family AND a.revision=p_revision AND a.claim_id=p_claim AND a.integration_id=p_integration
      AND a.confirmed_at IS NULL AND r.sealed_sha256=sha256(p_envelope) FOR UPDATE OF a NOWAIT FOR SHARE OF r NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  sampled:=clock_timestamp();
  IF observed<started OR sampled<observed OR sampled>=least(deadline,expiry) THEN RETURN NULL; END IF;
  UPDATE jumia_oauth_private.family SET revision=revision+1,sealed_envelope=p_envelope,
    token_expires_at=expiry,revision_at=sampled,pending_claim_id=NULL
    WHERE id=p_family AND revision=p_revision AND pending_claim_id=p_claim RETURNING revision INTO next_revision;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE jumia_oauth_private.refresh_attempt SET confirmed_at=sampled WHERE claim_id=p_claim;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=least(deadline,expiry) THEN RAISE lock_not_available; END IF;
  RETURN next_revision;
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON SCHEMA jumia_oauth_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,
  jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON ALL TABLES IN SCHEMA jumia_oauth_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,
  jumia_preflight_proof_writer,jumia_preflight_credential_reader;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA jumia_oauth_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_order_scheduler,jumia_quota_reserver,jumia_credential_loader,jumia_preflight_worker,
  jumia_preflight_proof_writer,jumia_preflight_credential_reader;
COMMIT;
