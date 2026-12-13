-- The isolated verifier can check its configured enrollment without reading
-- broker tables, user tokens, provider grants, or arbitrary owner rows.
CREATE FUNCTION experience_authorization.verify_builder_pilot_enrollment(
  p_enrollment uuid, p_actor uuid, p_merchant uuid
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM builder_authorization.connections AS enrollment
    WHERE enrollment.id = p_enrollment
      AND enrollment.provider_grant_id = 'pilot-private-store:' || p_enrollment::text
      AND enrollment.actor_user_id = p_actor
      AND enrollment.allowed_merchant_ids = ARRAY[p_merchant]
      AND enrollment.allow_create_store
      AND enrollment.status = 'revoked'
      AND enrollment.revoked_at IS NOT NULL
  );
$$;

REVOKE ALL ON FUNCTION experience_authorization.verify_builder_pilot_enrollment(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION experience_authorization.verify_builder_pilot_enrollment(uuid, uuid, uuid)
  TO baci_experience_verifier;
