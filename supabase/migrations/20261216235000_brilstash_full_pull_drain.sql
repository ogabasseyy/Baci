-- The partner sends page numbers, with no client-side session token. Never
-- allow a second immutable release until an operator records a completed
-- drain for the old release and the specific reviewed successor.
CREATE TABLE private.brilstash_full_drains (
  previous_digest text PRIMARY KEY REFERENCES private.brilstash_full_releases(digest),
  next_digest text NOT NULL UNIQUE CHECK (next_digest ~ '^[0-9a-f]{64}$' AND next_digest <> previous_digest),
  evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 1 AND 200),
  recorded_by name NOT NULL DEFAULT session_user,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private.brilstash_full_drains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.brilstash_full_drains FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.require_brilstash_full_drain() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE prior private.brilstash_full_releases%ROWTYPE;
BEGIN
  PERFORM 1 FROM private.brilstash_installations WHERE id=NEW.installation_id FOR UPDATE;
  SELECT * INTO prior FROM private.brilstash_full_releases
    WHERE installation_id=NEW.installation_id ORDER BY released_at DESC, id DESC LIMIT 1;
  IF FOUND AND (prior.revoked_at IS NULL OR NEW.released_at <= prior.released_at OR NOT EXISTS (
    SELECT FROM private.brilstash_full_drains d
    WHERE d.previous_digest=prior.digest AND d.next_digest=NEW.digest
      AND d.recorded_at >= prior.revoked_at AND d.recorded_at <= clock_timestamp()
  )) THEN RAISE check_violation USING MESSAGE='BrilStash pull drain required'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.require_brilstash_full_drain() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER require_full_pull_drain BEFORE INSERT ON private.brilstash_full_releases
FOR EACH ROW EXECUTE FUNCTION private.require_brilstash_full_drain();
