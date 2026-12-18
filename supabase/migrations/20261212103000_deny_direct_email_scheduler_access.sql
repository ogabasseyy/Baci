-- Scheduler state belongs to the owner-executed worker functions. Keep
-- direct reads and writes closed even if another policy is added later.
CREATE POLICY email_provider_budget_no_direct_access
  ON public.email_provider_budget AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (false) WITH CHECK (false);

CREATE POLICY email_campaign_jobs_no_direct_access
  ON public.email_campaign_jobs AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (false) WITH CHECK (false);
