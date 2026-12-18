CREATE OR REPLACE FUNCTION private.guard_customer_savings_start_date()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.start_date IS NOT DISTINCT FROM OLD.start_date THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'savings_start_date_in_past' USING ERRCODE = '22023';
END;
$$;

-- Guard customer writes that set a start date, including the savings RPC.
-- Existing goals can still be replayed, and privileged imports may retain
-- historical schedules.
CREATE OR REPLACE TRIGGER guard_customer_savings_start_date
BEFORE INSERT OR UPDATE OF start_date ON public.customer_savings_goals
FOR EACH ROW
WHEN (
  auth.uid() IS NOT NULL
  AND NEW.start_date < (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date
)
EXECUTE FUNCTION private.guard_customer_savings_start_date();
