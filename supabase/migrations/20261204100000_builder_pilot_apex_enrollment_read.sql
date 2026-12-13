-- Apex OAuth consent may admit the owner of the one completed pilot enrollment.
-- Run as the signed-in user: the existing connection and merchant RLS policies
-- must both allow the exact row. No broker row or merchant ID is returned.
CREATE FUNCTION public.is_builder_pilot_enrolled(p_enrollment uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM builder_authorization.connections AS enrollment
    JOIN public.merchants AS merchant
      ON merchant.id = enrollment.allowed_merchant_ids[1]
    WHERE enrollment.id = p_enrollment
      AND enrollment.provider_grant_id = 'pilot-private-store:' || p_enrollment::text
      AND enrollment.actor_user_id = (SELECT auth.uid())
      AND merchant.user_id = (SELECT auth.uid())
      AND enrollment.allow_create_store
      AND cardinality(enrollment.allowed_merchant_ids) = 1
      AND enrollment.status = 'revoked'
      AND enrollment.revoked_at IS NOT NULL
  );
$$;

REVOKE ALL ON FUNCTION public.is_builder_pilot_enrolled(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_builder_pilot_enrolled(uuid)
  TO authenticated;
