CREATE FUNCTION private.guard_customer_savings_start_date()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'savings_start_date_in_past' USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION private.guard_customer_savings_start_date() FROM PUBLIC;

-- Apply to new customer writes, including the authenticated savings RPC.
-- Existing goals can still be replayed, and privileged imports may retain
-- historical schedules.
CREATE TRIGGER guard_customer_savings_start_date
BEFORE INSERT ON public.customer_savings_goals
FOR EACH ROW
WHEN (
  auth.uid() IS NOT NULL
  AND NEW.start_date < (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date
)
EXECUTE FUNCTION private.guard_customer_savings_start_date();
