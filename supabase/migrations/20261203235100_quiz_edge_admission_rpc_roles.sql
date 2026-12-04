BEGIN;

-- The public schema grants service_role EXECUTE by default. These endpoints
-- belong exclusively to the restricted worker and signed-in player roles.
REVOKE ALL ON FUNCTION public.read_quiz_edge_source_control_v2(uuid)
  FROM service_role;
REVOKE ALL ON FUNCTION public.get_quiz_edge_pass_subject_v1(uuid)
  FROM service_role;

COMMIT;
