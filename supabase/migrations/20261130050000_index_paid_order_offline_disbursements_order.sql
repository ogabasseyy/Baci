-- Keep order-scoped repayment and cancellation lookups indexed.
CREATE INDEX IF NOT EXISTS paid_order_offline_disbursements_order_idx
  ON private.paid_order_offline_disbursements(order_id);
