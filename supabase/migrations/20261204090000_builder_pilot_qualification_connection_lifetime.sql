-- A pilot claim needs a live broker grant for the entire bounded qualification.
-- Keep ordinary build claims and their ten-minute lease unchanged.
CREATE OR REPLACE FUNCTION public.experience_lease_pilot_build(
  p_merchant uuid, p_connection uuid, p_version bigint, p_job uuid,
  p_attempt uuid, p_claim boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  connection_expires timestamptz;
  qualification_deadline timestamptz;
BEGIN
  IF p_connection IS NULL OR p_claim IS NULL OR NOT EXISTS (
    SELECT 1 FROM builder_authorization.connections c
    WHERE c.id = p_connection AND c.pilot_qualification
      AND c.actor_user_id = auth.uid() AND NOT c.allow_create_store
      AND c.allowed_merchant_ids = ARRAY[p_merchant]
      AND c.scopes @> ARRAY['storefront.read','storefront.write']::text[]
      AND c.scopes <@ ARRAY['storefront.read','storefront.write']::text[]
  ) THEN
    RAISE EXCEPTION 'BUILD_FAILED';
  END IF;
  IF p_claim THEN
    PERFORM public.experience_claim_build(p_merchant, p_connection, p_version, p_job, p_attempt);
    -- experience_claim_build locks and validates this exact connection until
    -- commit; a rejected claim rolls its job transition back with this call.
    SELECT c.expires_at INTO connection_expires
    FROM builder_authorization.connections c
    WHERE c.id = p_connection AND c.grant_version = p_version;
    qualification_deadline := clock_timestamp() + interval '55 minutes';
    IF connection_expires IS NULL OR connection_expires <= qualification_deadline THEN
      RAISE EXCEPTION 'BUILD_FAILED';
    END IF;
    UPDATE public.experience_jobs
    SET pilot_qualification_deadline = least(expires_at, qualification_deadline),
        pilot_qualification_attempt = p_attempt
    WHERE id = p_job AND merchant_id = p_merchant AND attempt_nonce = p_attempt;
  ELSE
    PERFORM public.experience_require_owner(p_merchant, p_connection, p_version);
    UPDATE public.experience_jobs
    SET lease_expires_at = least(pilot_qualification_deadline, clock_timestamp() + interval '10 minutes')
    WHERE id = p_job AND merchant_id = p_merchant AND attempt_nonce = p_attempt
      AND status = 'running' AND lease_expires_at > clock_timestamp()
      AND expires_at > clock_timestamp()
      AND pilot_qualification_attempt = p_attempt
      AND pilot_qualification_deadline > clock_timestamp();
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'BUILD_FAILED'; END IF;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.experience_lease_pilot_build(uuid,uuid,bigint,uuid,uuid,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.experience_lease_pilot_build(uuid,uuid,bigint,uuid,uuid,boolean)
  TO authenticated;
