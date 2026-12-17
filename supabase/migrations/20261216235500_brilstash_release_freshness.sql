-- A lock wait can outlive the statement's initial eligibility check.
CREATE FUNCTION private.check_brilstash_release_age() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.source_time <= clock_timestamp() - interval '26 hours' THEN
    RAISE check_violation USING MESSAGE='BrilStash snapshot expired during release';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.check_brilstash_release_age() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER check_full_release_age AFTER INSERT ON private.brilstash_full_releases
FOR EACH ROW EXECUTE FUNCTION private.check_brilstash_release_age();
