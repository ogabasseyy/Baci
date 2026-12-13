-- Disposable lifecycle fixture. External transfers and notification side effects
-- are simulated. The attach, inflow and settlement SQL are real.
ALTER TABLE public.piggyvest_order_account_requests
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
GRANT SELECT, UPDATE ON public.piggyvest_order_account_requests TO service_role;
CREATE POLICY fixture_invoice_worker ON public.piggyvest_order_account_requests
  TO service_role USING (true) WITH CHECK (true);
GRANT EXECUTE ON FUNCTION public.attach_piggyvest_order_account(text,text,text,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_piggyvest_order_account_inflow(text,bigint,text,uuid) TO service_role;

CREATE TABLE public.merchant_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid NOT NULL,
  wallet_id uuid, source_type text NOT NULL, source_id uuid NOT NULL, gateway text NOT NULL,
  gateway_reference text, gross_amount numeric(12,2) NOT NULL, gateway_fee numeric(10,2),
  platform_fee numeric(10,2), net_amount numeric(12,2) NOT NULL,
  payment_date timestamptz NOT NULL, expected_settlement_date date NOT NULL,
  actual_settlement_date date, status text NOT NULL, settlement_notified boolean,
  notification_sent_at timestamptz, description text, metadata jsonb
);
CREATE UNIQUE INDEX fixture_direct_settlement_identity ON public.merchant_settlements
  (source_type, source_id, gateway_reference) WHERE gateway_reference IS NOT NULL AND status != 'cancelled';
