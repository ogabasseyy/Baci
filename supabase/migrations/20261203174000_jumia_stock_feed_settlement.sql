-- Dormant reconciliation storage. Only a future fenced scheduler may issue
-- a lease or source authoritative outcomes; no new executable public RPC.
BEGIN;
CREATE TABLE jumia_stock_private.batch_member (
  batch_id uuid NOT NULL REFERENCES jumia_stock_private.batch(id),
  mapping_id uuid NOT NULL,
  seller_sku text COLLATE "C" NOT NULL CHECK (octet_length(seller_sku) BETWEEN 1 AND 256 AND btrim(seller_sku)<>''),
  product_id uuid NOT NULL,
  stock integer NOT NULL CHECK (stock>=0),
  outcome text COLLATE "C" CHECK (outcome IN ('applied','failed')),
  PRIMARY KEY(batch_id,mapping_id),
  UNIQUE(batch_id,seller_sku)
);
CREATE INDEX jumia_stock_member_mapping ON jumia_stock_private.batch_member(mapping_id,batch_id);
CREATE TABLE jumia_stock_private.reconciliation_lease (
  batch_id uuid NOT NULL REFERENCES jumia_stock_private.batch(id),
  lease_id uuid PRIMARY KEY,
  expires_at timestamptz NOT NULL CHECK(isfinite(expires_at)),
  is_current boolean NOT NULL DEFAULT true,
  UNIQUE(batch_id,lease_id)
);
CREATE UNIQUE INDEX jumia_stock_current_reconciliation
  ON jumia_stock_private.reconciliation_lease(batch_id) WHERE is_current;
-- Lease issuance cannot release mappings. Only the settlement transaction
-- inserts the separate receipt, atomically with all matching outcomes.
CREATE TABLE jumia_stock_private.settlement_receipt (
  batch_id uuid PRIMARY KEY,
  lease_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  feed_id uuid NOT NULL,
  settled_at timestamptz NOT NULL CHECK(isfinite(settled_at)),
  FOREIGN KEY(batch_id,lease_id) REFERENCES jumia_stock_private.reconciliation_lease(batch_id,lease_id)
);
ALTER TABLE jumia_stock_private.batch_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_stock_private.reconciliation_lease ENABLE ROW LEVEL SECURITY;
ALTER TABLE jumia_stock_private.settlement_receipt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_stock_private.batch_member,jumia_stock_private.reconciliation_lease,jumia_stock_private.settlement_receipt
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;

CREATE FUNCTION jumia_stock_private.pin_reconciliation_lease()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.is_current AND NOT NEW.is_current AND ROW(NEW.batch_id,NEW.lease_id,NEW.expires_at)
      IS NOT DISTINCT FROM ROW(OLD.batch_id,OLD.lease_id,OLD.expires_at) THEN RETURN NEW; END IF;
  END IF;
  RAISE check_violation USING MESSAGE='Retire stock reconciliation leases; never replace or reuse an ID';
END $$;
CREATE TRIGGER pin_stock_reconciliation_lease BEFORE UPDATE OR DELETE ON jumia_stock_private.reconciliation_lease
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.pin_reconciliation_lease();
CREATE FUNCTION jumia_stock_private.pin_settlement_receipt()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  RAISE check_violation USING MESSAGE='Stock settlement receipts are append-only';
END $$;
CREATE TRIGGER pin_stock_settlement_receipt BEFORE UPDATE OR DELETE ON jumia_stock_private.settlement_receipt
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.pin_settlement_receipt();

CREATE FUNCTION jumia_stock_private.pin_claimed_frame()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF OLD.state<>'new' AND
    ROW(NEW.id,NEW.environment,NEW.merchant_id,NEW.integration_id,NEW.shop_id,NEW.marketplace_key,NEW.connection_type,
      NEW.credential_revision,NEW.payload_sha256,NEW.lease_id,NEW.lease_until,NEW.proof_id,NEW.proof_until)
    IS DISTINCT FROM
    ROW(OLD.id,OLD.environment,OLD.merchant_id,OLD.integration_id,OLD.shop_id,OLD.marketplace_key,OLD.connection_type,
      OLD.credential_revision,OLD.payload_sha256,OLD.lease_id,OLD.lease_until,OLD.proof_id,OLD.proof_until)
  THEN RAISE check_violation USING MESSAGE='Claimed stock frame is immutable'; END IF;
  IF OLD.state IN ('unknown','accepted') AND (NEW.state='new'
    OR NEW.attempt_id IS DISTINCT FROM OLD.attempt_id
    OR NEW.quota_jti IS DISTINCT FROM OLD.quota_jti OR NEW.attempted_at IS DISTINCT FROM OLD.attempted_at)
  THEN RAISE check_violation USING MESSAGE='Stock attempt identity is immutable'; END IF;
  IF OLD.state='accepted' AND (NEW.state<>'accepted' OR NEW.feed_id IS DISTINCT FROM OLD.feed_id
    OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at)
  THEN RAISE check_violation USING MESSAGE='Stock acceptance is immutable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pin_claimed_stock_frame BEFORE UPDATE ON jumia_stock_private.batch
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.pin_claimed_frame();

CREATE FUNCTION jumia_stock_private.pin_claimed_member()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE parent_id uuid; parent_state text;
BEGIN
  IF TG_OP='DELETE' THEN parent_id:=OLD.batch_id;
  ELSE parent_id:=NEW.batch_id; END IF;
  IF TG_OP='UPDATE' AND NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
    RAISE check_violation USING MESSAGE='Stock members cannot move between batches';
  END IF;
  -- Storage primitives lock parent before member rows. Direct member DML
  -- must not wait for the parent while holding a member row lock.
  SELECT state INTO parent_state FROM jumia_stock_private.batch WHERE id=parent_id FOR UPDATE NOWAIT;
  IF parent_state='new' THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF NEW.outcome IS NOT NULL THEN
      RAISE check_violation USING MESSAGE='Unclaimed stock members cannot have outcomes';
    END IF;
    RETURN NEW;
  END IF;
  IF parent_state='accepted' AND TG_OP='UPDATE' THEN
    IF ROW(NEW.mapping_id,NEW.seller_sku,NEW.product_id,NEW.stock)
      IS NOT DISTINCT FROM ROW(OLD.mapping_id,OLD.seller_sku,OLD.product_id,OLD.stock)
      AND OLD.outcome IS NULL AND NEW.outcome IS NOT NULL THEN RETURN NEW; END IF;
  END IF;
  RAISE check_violation USING MESSAGE='Claimed stock member identity and recorded outcomes are immutable';
END $$;
CREATE TRIGGER pin_claimed_stock_member BEFORE INSERT OR UPDATE OR DELETE ON jumia_stock_private.batch_member
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.pin_claimed_member();

-- Call only after locking the parent batch FOR UPDATE. Its FK excludes
-- member inserts during this transaction; pin existing rows in key order.
CREATE FUNCTION jumia_stock_private.locked_frame_sha256(p_batch uuid)
RETURNS bytea LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT CASE WHEN count(*) BETWEEN 1 AND 100 THEN
    sha256(convert_to(jsonb_agg(jsonb_build_object('mappingId',mapping_id,
      'sellerSku',seller_sku,'id',product_id,'stock',stock) ORDER BY mapping_id)::text,'UTF8')) END
  FROM (SELECT mapping_id,seller_sku,product_id,stock FROM jumia_stock_private.batch_member
    WHERE batch_id=p_batch ORDER BY mapping_id LIMIT 101 FOR UPDATE NOWAIT) members
$$;

-- The future authenticated stock adapter must use this member-bound claim;
-- the lower-level claim only coordinates a pre-verified batch and quota.
CREATE FUNCTION jumia_stock_private.claim_bound_attempt(
  p_batch uuid,p_lease uuid,p_proof uuid,p_jti uuid,p_issued numeric,p_expires numeric
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE expected bytea; target_environment text; mapping uuid;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
  SELECT payload_sha256,environment INTO expected,target_environment FROM jumia_stock_private.batch
    WHERE id=p_batch AND lease_id=p_lease AND proof_id=p_proof AND state='new' FOR UPDATE NOWAIT;
  IF NOT FOUND OR jumia_stock_private.locked_frame_sha256(p_batch) IS DISTINCT FROM expected THEN RETURN NULL; END IF;
  -- Independent batches can contain the same mapping. Fence overlapping
  -- claims in key order before looking for previously unresolved work.
  FOR mapping IN SELECT mapping_id FROM jumia_stock_private.batch_member WHERE batch_id=p_batch ORDER BY mapping_id LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended('jumia-stock/'||target_environment||'/'||mapping::text,0)) THEN RETURN NULL; END IF;
  END LOOP;
  IF EXISTS (
    SELECT FROM jumia_stock_private.batch_member prepared
    JOIN jumia_stock_private.batch_member earlier ON earlier.mapping_id=prepared.mapping_id
    JOIN jumia_stock_private.batch b ON b.id=earlier.batch_id
    WHERE prepared.batch_id=p_batch AND b.id<>p_batch AND b.environment=target_environment
      AND b.state IN ('unknown','accepted')
      AND NOT EXISTS (SELECT FROM jumia_stock_private.settlement_receipt receipt
        WHERE receipt.batch_id=b.id AND receipt.attempt_id=b.attempt_id AND receipt.feed_id=b.feed_id)
  ) THEN RETURN NULL; END IF;
  RETURN jumia_stock_private.claim_attempt(p_batch,p_lease,p_proof,p_jti,p_issued,p_expires);
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

-- Caller must have already validated the exact scope and complete,
-- authenticated provider feed. This primitive pins mapping membership and
-- commits all terminal outcomes or none. It never rewrites catalog stock,
-- opens a new batch, resends a feed, or advances an uncertain mapping.
CREATE FUNCTION jumia_stock_private.settle_feed(
  p_batch uuid, p_lease uuid, p_attempt uuid, p_feed uuid, p_outcomes jsonb
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  deadline timestamptz; accepted timestamptz; sampled timestamptz; finished timestamptz;
  quota_sample timestamptz; received integer; expected integer; updated integer; frame_hash bytea;
BEGIN
  IF jsonb_typeof(p_outcomes) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  received:=jsonb_array_length(p_outcomes);
  IF received NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
  SELECT accepted_at,payload_sha256 INTO accepted,frame_hash FROM jumia_stock_private.batch
    WHERE id=p_batch AND lease_id<>p_lease AND state='accepted' AND attempt_id=p_attempt AND feed_id=p_feed FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT expires_at INTO deadline FROM jumia_stock_private.reconciliation_lease
    WHERE batch_id=p_batch AND lease_id=p_lease AND is_current FOR UPDATE NOWAIT;
  IF NOT FOUND OR EXISTS (SELECT FROM jumia_stock_private.settlement_receipt WHERE batch_id=p_batch) THEN RETURN false; END IF;
  SELECT observed_at INTO STRICT quota_sample FROM jumia_quota_private.bucket WHERE singleton;
  sampled:=clock_timestamp();
  IF sampled<greatest(accepted,quota_sample) OR sampled>=deadline THEN RETURN false; END IF;
  IF jumia_stock_private.locked_frame_sha256(p_batch) IS DISTINCT FROM frame_hash THEN RETURN false; END IF;

  SELECT count(*) INTO expected FROM (
    SELECT FROM jumia_stock_private.batch_member WHERE batch_id=p_batch LIMIT 101
  ) members;
  IF expected<>received THEN RETURN false; END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(p_outcomes) AS item(value)
    WHERE CASE WHEN jsonb_typeof(value)<>'object' THEN true ELSE
      value - ARRAY['mappingId','sellerSku','productId','stock','outcome'] <> '{}'::jsonb
      OR jsonb_typeof(value->'mappingId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(value->'sellerSku') IS DISTINCT FROM 'string'
      OR jsonb_typeof(value->'productId') IS DISTINCT FROM 'string'
      OR jsonb_typeof(value->'stock') IS DISTINCT FROM 'number'
      OR jsonb_typeof(value->'outcome') IS DISTINCT FROM 'string'
      OR (value->>'outcome') COLLATE "C" NOT IN ('applied','failed') END
  ) OR (
    SELECT count(DISTINCT (value->>'mappingId') COLLATE "C") FROM jsonb_array_elements(p_outcomes) AS item(value)
  )<>received THEN RETURN false; END IF;
  UPDATE jumia_stock_private.batch_member member SET outcome=item.value->>'outcome'
    FROM jsonb_array_elements(p_outcomes) AS item(value)
    WHERE member.batch_id=p_batch AND member.mapping_id::text COLLATE "C"=item.value->>'mappingId'
      AND member.seller_sku=item.value->>'sellerSku'
      AND member.product_id::text COLLATE "C"=item.value->>'productId'
      AND to_jsonb(member.stock)=item.value->'stock'
      AND member.outcome IS NULL;
  GET DIAGNOSTICS updated=ROW_COUNT;
  IF updated<>expected THEN RAISE lock_not_available; END IF;
  INSERT INTO jumia_stock_private.settlement_receipt(batch_id,lease_id,attempt_id,feed_id,settled_at)
    VALUES(p_batch,p_lease,p_attempt,p_feed,sampled);
  finished:=clock_timestamp();
  IF finished<sampled OR finished>=deadline THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN lock_not_available OR unique_violation THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION jumia_stock_private.settle_feed(uuid,uuid,uuid,uuid,jsonb),
  jumia_stock_private.pin_claimed_frame(),jumia_stock_private.pin_claimed_member(),jumia_stock_private.locked_frame_sha256(uuid),
  jumia_stock_private.pin_reconciliation_lease(),jumia_stock_private.pin_settlement_receipt(),
  jumia_stock_private.claim_bound_attempt(uuid,uuid,uuid,uuid,numeric,numeric)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
COMMIT;
