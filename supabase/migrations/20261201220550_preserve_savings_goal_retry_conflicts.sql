-- Validate actual writes after conflict resolution. A keyed retry that loses
-- the INSERT ... ON CONFLICT DO NOTHING race writes no row and can replay the
-- winner, even when its original start date has now passed.
CREATE OR REPLACE TRIGGER guard_customer_savings_start_date
AFTER INSERT OR UPDATE OF start_date ON public.customer_savings_goals
FOR EACH ROW
WHEN (
  auth.uid() IS NOT NULL
  AND NEW.start_date < (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date
)
EXECUTE FUNCTION private.guard_customer_savings_start_date();
