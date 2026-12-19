-- Existing rows carry no evidence of an unsatisfied delivery obligation.
-- Only the winning manual INSERT sets this hint; ledger ownership and a
-- fresh scheduled provider listing remain necessary for delivery.
ALTER TABLE public.jumia_orders
  ADD COLUMN IF NOT EXISTS manual_origin boolean NOT NULL DEFAULT false;
