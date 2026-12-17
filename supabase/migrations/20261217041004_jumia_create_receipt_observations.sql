BEGIN;

CREATE INDEX IF NOT EXISTS jumia_create_feed_group_proof_id ON jumia_create_private.feed_group(proof_id);

-- The journal records what the private one-shot observer actually saw, NOT
-- what was attached. It is independent of the R2 scope and feed-key locks:
-- two different attempts recording the same feed lock distinct index keys.
CREATE TABLE jumia_create_private.create_receipt_observation (
  environment text COLLATE "C" NOT NULL CHECK (environment IN ('production','staging')),
  feed_id uuid NOT NULL,
  attempt_id uuid NOT NULL REFERENCES jumia_create_private.attempt(attempt_id),
  observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
  PRIMARY KEY (environment,feed_id,attempt_id)
);
CREATE INDEX jumia_create_receipt_observation_attempt ON jumia_create_private.create_receipt_observation(attempt_id,feed_id);
ALTER TABLE jumia_create_private.create_receipt_observation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON jumia_create_private.create_receipt_observation
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
CREATE TRIGGER pin_create_receipt_observation BEFORE UPDATE OR DELETE ON jumia_create_private.create_receipt_observation
  FOR EACH ROW EXECUTE FUNCTION jumia_create_private.pin_create_receipt();

CREATE OR REPLACE FUNCTION jumia_create_private.create_receipt_is_disputed(p_attempt uuid,p_environment text,p_feed uuid)
RETURNS boolean LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM jumia_create_private.create_receipt_conflict x WHERE x.attempt_id=p_attempt)
    OR EXISTS (SELECT FROM jumia_create_private.create_receipt_conflict x WHERE x.environment=p_environment AND x.feed_id=p_feed)
    OR EXISTS (SELECT FROM jumia_create_private.create_receipt_observation x WHERE x.attempt_id=p_attempt AND x.feed_id<>p_feed)
    OR EXISTS (SELECT FROM jumia_create_private.create_receipt_observation x
      WHERE x.environment=p_environment AND x.feed_id=p_feed AND x.attempt_id<>p_attempt)
$$;

ALTER FUNCTION jumia_create_private.record_create_receipt(jsonb,uuid) RENAME TO attach_create_receipt;

CREATE FUNCTION jumia_create_private.record_create_receipt(p_frame jsonb,p_feed uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path='' SET lock_timeout='200ms' AS $$
DECLARE a jumia_create_private.attempt; t timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' OR current_setting('transaction_read_only')<>'off'
    OR current_setting('synchronous_commit')<>'on' OR current_setting('fsync')<>'on' THEN RETURN false; END IF;
  BEGIN
    IF p_feed IS NULL OR jsonb_typeof(p_frame) IS DISTINCT FROM 'object' OR octet_length(p_frame::text)>1048576
      OR p_feed=(p_frame->>'attemptId')::uuid THEN RETURN false; END IF;
    SELECT x.* INTO a FROM jumia_create_private.attempt x WHERE x.attempt_id=(p_frame->>'attemptId')::uuid;
    IF NOT FOUND OR a.frame IS DISTINCT FROM p_frame OR a.created_xid IS NOT DISTINCT FROM pg_current_xact_id_if_assigned()
      OR pg_xact_status(a.created_xid) IS DISTINCT FROM 'committed' THEN RETURN false; END IF;
    t:=clock_timestamp();
    IF t<a.attempted_at THEN RETURN false; END IF;
    INSERT INTO jumia_create_private.create_receipt_observation(environment,feed_id,attempt_id,observed_at)
      VALUES(a.frame#>>'{scope,environment}',p_feed,a.attempt_id,t)
      ON CONFLICT DO NOTHING;
  EXCEPTION WHEN lock_not_available OR data_exception THEN RETURN false;
  END;
  -- Attachment can refuse or roll back under its own exception block,
  -- without rolling back the observation above. Only attachment checks
  -- live scope and can create settlement work. The store must commit false
  -- results too: false is not a reason to discard a committed dispute.
  RETURN jumia_create_private.attach_create_receipt(p_frame,p_feed);
END $$;

REVOKE ALL ON FUNCTION jumia_create_private.record_create_receipt(jsonb,uuid),
  jumia_create_private.attach_create_receipt(jsonb,uuid)
  FROM PUBLIC,anon,authenticated,service_role,authenticator,jumia_preflight_worker,jumia_preflight_proof_writer,
    jumia_quota_reserver,jumia_credential_loader;
COMMIT;
