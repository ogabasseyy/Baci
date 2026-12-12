-- Dormant transactional state for a future verified stock scheduler.
-- No issuer or public entry point: only trusted owner code can seed a batch.
BEGIN;
CREATE SCHEMA jumia_stock_private;
REVOKE ALL ON SCHEMA jumia_stock_private FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_quota_reserver,jumia_credential_loader;

CREATE TABLE jumia_stock_private.batch (
  id uuid PRIMARY KEY,
  lease_id uuid NOT NULL,
  proof_id uuid NOT NULL UNIQUE,
  lease_until timestamptz NOT NULL CHECK (isfinite(lease_until)),
  proof_until timestamptz NOT NULL CHECK (isfinite(proof_until) AND proof_until<=lease_until),
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('staging','production')),
  merchant_id uuid NOT NULL,
  integration_id uuid NOT NULL,
  shop_id uuid NOT NULL,
  marketplace_key text COLLATE "C" NOT NULL CHECK (
    marketplace_key=btrim(marketplace_key) AND octet_length(marketplace_key) BETWEEN 1 AND 256
    AND lower(marketplace_key) NOT IN ('default','oauth')
  ),
  connection_type text COLLATE "C" NOT NULL CHECK (connection_type IN ('oauth','self_authorization')),
  credential_revision bigint NOT NULL CHECK (credential_revision>0),
  payload_sha256 bytea NOT NULL CHECK (octet_length(payload_sha256)=32),
  state text COLLATE "C" NOT NULL DEFAULT 'new',
  attempt_id uuid UNIQUE,
  quota_jti uuid UNIQUE,
  attempted_at timestamptz,
  feed_id uuid,
  accepted_at timestamptz,
  UNIQUE (environment,feed_id),
  CHECK (
    (state='new' AND attempt_id IS NULL AND quota_jti IS NULL AND attempted_at IS NULL AND feed_id IS NULL AND accepted_at IS NULL)
    OR (state IN ('unknown','accepted') AND attempt_id IS NOT NULL AND quota_jti IS NOT NULL AND attempted_at IS NOT NULL
      AND isfinite(attempted_at) AND attempted_at<proof_until
      AND ((state='unknown' AND feed_id IS NULL AND accepted_at IS NULL)
        OR (state='accepted' AND feed_id IS NOT NULL AND accepted_at IS NOT NULL AND isfinite(accepted_at)
          AND accepted_at>=attempted_at AND accepted_at<lease_until)))
  )
);
ALTER TABLE jumia_stock_private.batch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_stock_private.batch FROM PUBLIC,anon,authenticated,service_role,authenticator,
  jumia_quota_reserver,jumia_credential_loader;

-- An eventual outer capability must first verify current tenant, grant,
-- mapping generation, immutable payload and proof authority. This private
-- primitive then locks and transitions the very same batch. No released or
-- expired claim can turn an unknown attempt back into a new attempt.
CREATE FUNCTION jumia_stock_private.claim_attempt(
  p_batch uuid,p_lease uuid,p_proof uuid,p_jti uuid,p_issued numeric,p_expires numeric
) RETURNS uuid LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE row jumia_stock_private.batch%ROWTYPE; attempt uuid; deadline timestamptz; sampled timestamptz;
  quota_sample timestamptz; finished timestamptz;
BEGIN
  -- Batch first, quota bucket second. No quota holder may wait on a batch.
  SELECT * INTO row FROM jumia_stock_private.batch
    WHERE id=p_batch AND lease_id=p_lease AND proof_id=p_proof AND state='new' FOR UPDATE NOWAIT;
  IF NOT FOUND OR clock_timestamp()>=row.proof_until THEN RETURN NULL; END IF;
  IF jumia_quota_private.take_slot(p_jti,p_issued,p_expires) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT observed_at INTO STRICT quota_sample FROM jumia_quota_private.bucket WHERE singleton;
  deadline:=least(row.proof_until,to_timestamp(p_expires::double precision));
  sampled:=clock_timestamp();
  IF sampled<quota_sample OR sampled>=deadline THEN RAISE lock_not_available; END IF;
  UPDATE jumia_stock_private.batch SET state='unknown',attempt_id=gen_random_uuid(),quota_jti=p_jti,attempted_at=sampled
    WHERE id=row.id AND state='new' RETURNING attempt_id INTO attempt;
  -- Roll back the quota insertion with the batch transition if authority
  -- expires during the transaction. Never refund a committed attempt.
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=deadline THEN RAISE lock_not_available; END IF;
  RETURN attempt;
EXCEPTION WHEN lock_not_available OR unique_violation THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_stock_private.record_acceptance(
  p_batch uuid,p_lease uuid,p_attempt uuid,p_feed uuid
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE lease_deadline timestamptz; attempted timestamptz; sampled timestamptz; quota_sample timestamptz; finished timestamptz;
BEGIN
  IF p_feed IS NULL OR p_feed IN ('00000000-0000-0000-0000-000000000000','ffffffff-ffff-ffff-ffff-ffffffffffff') THEN
    RETURN false;
  END IF;
  SELECT lease_until,attempted_at INTO lease_deadline,attempted FROM jumia_stock_private.batch
    WHERE id=p_batch AND lease_id=p_lease AND attempt_id=p_attempt AND state='unknown' FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT observed_at INTO STRICT quota_sample FROM jumia_quota_private.bucket WHERE singleton;
  sampled:=clock_timestamp();
  -- A known feed can be recorded after the send permit expires, but only
  -- by the original live lease. No acknowledgement is not an acceptance.
  IF sampled>=lease_deadline OR sampled<greatest(attempted,quota_sample) THEN RETURN false; END IF;
  UPDATE jumia_stock_private.batch SET state='accepted',feed_id=p_feed,accepted_at=sampled WHERE id=p_batch;
  IF NOT FOUND THEN RAISE lock_not_available; END IF;
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=lease_deadline THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN lock_not_available OR unique_violation THEN RETURN false;
END $$;

REVOKE ALL ON FUNCTION jumia_stock_private.claim_attempt(uuid,uuid,uuid,uuid,numeric,numeric),
  jumia_stock_private.record_acceptance(uuid,uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
COMMIT;
