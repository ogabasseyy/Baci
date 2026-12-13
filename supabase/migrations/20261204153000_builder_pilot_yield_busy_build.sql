-- A runner busy rejection occurs before sandbox dispatch. Requeue only the
-- exact live pilot attempt so a fresh finalize call can retry the same job.
CREATE FUNCTION public.experience_yield_pilot_build(
  p_merchant uuid, p_connection uuid, p_version bigint, p_job uuid,
  p_attempt uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.experience_require_owner(p_merchant, p_connection, p_version);
  UPDATE public.experience_jobs
  SET status = 'queued',
      attempt_nonce = gen_random_uuid(),
      lease_expires_at = NULL,
      pilot_qualification_deadline = NULL,
      pilot_qualification_attempt = NULL
  WHERE id = p_job AND merchant_id = p_merchant AND attempt_nonce = p_attempt
    AND status = 'running' AND pilot_qualification_attempt = p_attempt
    AND lease_expires_at > clock_timestamp()
    AND expires_at > clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'BUILD_FAILED'; END IF;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.experience_yield_pilot_build(uuid,uuid,bigint,uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.experience_yield_pilot_build(uuid,uuid,bigint,uuid,uuid)
  TO authenticated;
