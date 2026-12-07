-- Track when 30-day Ogabassey Assurance expiry reminders were sent to policyholders
ALTER TABLE public.order_insurance_policies
ADD COLUMN IF NOT EXISTS expiry_reminder_sent_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_order_insurance_policies_expiring_active
ON public.order_insurance_policies (merchant_id, policy_expiry_date)
WHERE status = 'active' AND expiry_reminder_sent_at IS NULL;
