CREATE INDEX IF NOT EXISTS paid_order_bank_evidence_merchant_transaction_idx
  ON private.paid_order_bank_evidence (merchant_id, bank_transaction_id);
