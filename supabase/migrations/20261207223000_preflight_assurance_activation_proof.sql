-- Add a fail-closed server-proof preflight check for Option B customer
-- insurance activation so missing or mismatched Vault secrets reject BEFORE
-- claiming a processing slot or initiating an external MyCover activation.

CREATE OR REPLACE FUNCTION "public"."verify_insurance_activation_proof_ready"(
  "p_reference_id" "text",
  "p_server_proof" "jsonb"
)
RETURNS boolean
LANGUAGE "plpgsql"
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  RETURN public.insurance_activation_server_proof_valid(
    p_server_proof,
    '00000000-0000-0000-0000-000000000000'::uuid,
    'preflight',
    p_reference_id,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION "public"."verify_insurance_activation_proof_ready"(
  "text", "jsonb"
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."verify_insurance_activation_proof_ready"(
  "text", "jsonb"
) TO "authenticated";
