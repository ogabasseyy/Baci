-- Owner-only bridge from a current independent /shops observation to a known
-- stock feed. Never issues a send attempt, credential, route or quota slot.
BEGIN;
CREATE TABLE jumia_stock_private.reconciliation_scope (
  lease_id uuid PRIMARY KEY REFERENCES jumia_stock_private.reconciliation_lease(lease_id),
  observation_id uuid NOT NULL,
  scope jsonb NOT NULL CHECK(jsonb_typeof(scope)='object'),
  expires_ms bigint NOT NULL CHECK(expires_ms BETWEEN 1 AND 9007199254740991)
);
ALTER TABLE jumia_stock_private.reconciliation_scope ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_stock_private.reconciliation_scope
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
CREATE TRIGGER keep_reconciliation_scope BEFORE UPDATE OR DELETE ON jumia_stock_private.reconciliation_scope
  FOR EACH ROW EXECUTE FUNCTION jumia_stock_private.keep_source_evidence();

-- Call only with the exact accepted batch locked. Observation validation
-- checks live entitlement and pins the actual grant and selected integration.
CREATE FUNCTION jumia_stock_private.current_feed_authority(
  b jumia_stock_private.batch,p_observation uuid,p_scope jsonb
) RETURNS bigint LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  origin jumia_stock_private.source_approval%ROWTYPE;
  bound_authority uuid; observation jsonb; expires bigint;
BEGIN
  IF b.state<>'accepted' OR b.feed_id IS NULL OR b.attempt_id IS NULL
    OR (p_scope->>'merchantId') COLLATE "C" IS DISTINCT FROM b.merchant_id::text
    OR (p_scope->>'integrationId') COLLATE "C" IS DISTINCT FROM b.integration_id::text
    OR (p_scope->>'shopId') COLLATE "C" IS DISTINCT FROM b.shop_id::text
    OR (p_scope->>'environment') COLLATE "C" IS DISTINCT FROM b.environment
    OR (p_scope->>'connectionType') COLLATE "C" IS DISTINCT FROM b.connection_type
  THEN RETURN NULL; END IF;
  SELECT authority_id INTO bound_authority FROM jumia_stock_private.dispatch_receipt
    WHERE batch_id=b.id AND attempt_id=b.attempt_id;
  IF NOT FOUND OR (CASE WHEN b.connection_type='oauth' THEN p_scope->>'familyId'
    ELSE p_scope->>'authorizationId' END) COLLATE "C" IS DISTINCT FROM bound_authority::text THEN RETURN NULL; END IF;
  SELECT * INTO origin FROM jumia_stock_private.source_approval WHERE batch_id=b.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  observation:=jumia_operational_private.read_observation(p_observation,p_scope);
  IF observation IS NULL OR (p_scope->>'grantRevision')::bigint<b.credential_revision
    OR observation->'stockMarketplace' IS DISTINCT FROM jsonb_build_object('countryCode',origin.country_code,
      'marketplaceKey',b.marketplace_key)
    OR (observation->>'observedAt')::bigint<floor(extract(epoch FROM b.accepted_at)*1000)
  THEN RETURN NULL; END IF;
  expires:=(observation->>'expiresAt')::bigint;
  RETURN CASE WHEN clock_timestamp()<to_timestamp(expires/1000.0) THEN expires END;
EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_stock_private.open_feed_reconciliation(
  p_batch uuid,p_observation uuid,p_scope jsonb,p_expected_previous uuid
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  b jumia_stock_private.batch%ROWTYPE;
  previous jumia_stock_private.reconciliation_lease%ROWTYPE;
  authority jumia_stock_private.reconciliation_scope%ROWTYPE;
  expires bigint; issued uuid; new_revision bigint; previous_revision bigint;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
  THEN RETURN NULL; END IF;
  SELECT * INTO b FROM jumia_stock_private.batch WHERE id=p_batch AND state='accepted' FOR UPDATE NOWAIT;
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_stock_private.settlement_receipt WHERE batch_id=b.id) THEN RETURN NULL; END IF;
  expires:=jumia_stock_private.current_feed_authority(b,p_observation,p_scope);
  IF expires IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO previous FROM jumia_stock_private.reconciliation_lease
    WHERE batch_id=b.id AND is_current FOR UPDATE NOWAIT;
  IF FOUND THEN
    SELECT * INTO authority FROM jumia_stock_private.reconciliation_scope WHERE lease_id=previous.lease_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF authority.observation_id=p_observation AND authority.scope=p_scope AND previous.expires_at>clock_timestamp()
    THEN RETURN previous.lease_id; END IF;
    new_revision:=(p_scope->>'grantRevision')::bigint;
    previous_revision:=(authority.scope->>'grantRevision')::bigint;
    -- The old proof may be briefly unreadable due to NOWAIT contention.
    -- A null observation alone cannot retire a still-live predecessor.
    IF p_expected_previous IS DISTINCT FROM previous.lease_id
      OR new_revision<previous_revision
      OR (previous.expires_at>clock_timestamp() AND new_revision=previous_revision)
    THEN RETURN NULL; END IF;
    UPDATE jumia_stock_private.reconciliation_lease SET is_current=false WHERE lease_id=previous.lease_id;
  ELSIF p_expected_previous IS NOT NULL THEN RETURN NULL;
  END IF;
  issued:=gen_random_uuid();
  INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at)
    VALUES(b.id,issued,to_timestamp(expires/1000.0));
  INSERT INTO jumia_stock_private.reconciliation_scope(lease_id,observation_id,scope,expires_ms)
    VALUES(issued,p_observation,p_scope,expires);
  IF jumia_stock_private.current_feed_authority(b,p_observation,p_scope) IS DISTINCT FROM expires
  THEN RAISE lock_not_available; END IF;
  RETURN issued;
EXCEPTION WHEN lock_not_available OR unique_violation THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_stock_private.load_feed_reconciliation(p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE
  batch_key uuid; b jumia_stock_private.batch%ROWTYPE;
  authority jumia_stock_private.reconciliation_scope%ROWTYPE; mappings jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
  THEN RETURN NULL; END IF;
  SELECT batch_id INTO batch_key FROM jumia_stock_private.reconciliation_lease WHERE lease_id=p_lease AND is_current;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO b FROM jumia_stock_private.batch WHERE id=batch_key AND state='accepted' FOR UPDATE NOWAIT;
  IF NOT FOUND OR EXISTS(SELECT FROM jumia_stock_private.settlement_receipt WHERE batch_id=b.id) THEN RETURN NULL; END IF;
  PERFORM 1 FROM jumia_stock_private.reconciliation_lease
    WHERE lease_id=p_lease AND batch_id=b.id AND is_current AND expires_at>clock_timestamp() FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO authority FROM jumia_stock_private.reconciliation_scope WHERE lease_id=p_lease;
  IF NOT FOUND OR jumia_stock_private.current_feed_authority(b,authority.observation_id,authority.scope)
      IS DISTINCT FROM authority.expires_ms
    OR jumia_stock_private.locked_frame_sha256(b.id) IS DISTINCT FROM b.payload_sha256 THEN RETURN NULL; END IF;
  SELECT jsonb_agg(jsonb_build_object('mappingId',m.mapping_id,'sellerSku',m.seller_sku,'id',m.product_id,'stock',m.stock)
    ORDER BY m.mapping_id) INTO mappings FROM jumia_stock_private.batch_member m WHERE m.batch_id=b.id;
  IF clock_timestamp()>=to_timestamp(authority.expires_ms/1000.0) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('state','accepted','leaseId',p_lease,'batchId',b.id,'feedId',b.feed_id,'attemptId',b.attempt_id,
    'expiresAt',authority.expires_ms,'mappings',mappings,'scope',jsonb_build_object(
      'environment',b.environment,'merchantId',b.merchant_id,'integrationId',b.integration_id,'shopId',b.shop_id,
      'marketplaceKey',b.marketplace_key,'connectionType',b.connection_type,'grantRevision',authority.scope->>'grantRevision'));
EXCEPTION WHEN lock_not_available THEN RETURN NULL;
END $$;

CREATE FUNCTION jumia_stock_private.settle_authorized_feed(
  p_batch uuid,p_lease uuid,p_attempt uuid,p_feed uuid,p_outcomes jsonb
) RETURNS boolean LANGUAGE plpgsql VOLATILE STRICT SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE work jsonb; authority jumia_stock_private.reconciliation_scope%ROWTYPE;
BEGIN
  work:=jumia_stock_private.load_feed_reconciliation(p_lease);
  IF work IS NULL OR (work->>'batchId') COLLATE "C" IS DISTINCT FROM p_batch::text
    OR (work->>'attemptId') COLLATE "C" IS DISTINCT FROM p_attempt::text
    OR (work->>'feedId') COLLATE "C" IS DISTINCT FROM p_feed::text THEN RETURN false; END IF;
  IF jumia_stock_private.settle_feed(p_batch,p_lease,p_attempt,p_feed,p_outcomes) IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO STRICT authority FROM jumia_stock_private.reconciliation_scope WHERE lease_id=p_lease;
  IF jumia_operational_private.read_observation(authority.observation_id,authority.scope) IS NULL
    OR clock_timestamp()>=to_timestamp(authority.expires_ms/1000.0) THEN RAISE lock_not_available; END IF;
  RETURN true;
EXCEPTION WHEN lock_not_available THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION jumia_stock_private.current_feed_authority(jumia_stock_private.batch,uuid,jsonb),
  jumia_stock_private.open_feed_reconciliation(uuid,uuid,jsonb,uuid),jumia_stock_private.load_feed_reconciliation(uuid),
  jumia_stock_private.settle_authorized_feed(uuid,uuid,uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_quota_reserver,jumia_credential_loader;
COMMIT;
