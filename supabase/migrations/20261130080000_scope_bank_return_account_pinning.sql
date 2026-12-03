-- Bind the configured account only to incoming bank-transfer evidence.
CREATE OR REPLACE FUNCTION private.prevent_bank_account_rotation_with_open_return_claim()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.bank_account_id IS DISTINCT FROM NEW.bank_account_id AND (
    EXISTS (
      SELECT 1 FROM private.paid_order_offline_disbursements claim
      JOIN public.orders claim_order ON claim_order.id = claim.order_id
      WHERE claim_order.merchant_id = OLD.merchant_id
        AND claim.account_id = OLD.bank_account_id
        AND claim.evidence_id IS NULL
    ) OR EXISTS (
      SELECT 1 FROM private.paid_order_bank_evidence entry
      JOIN public.orders o ON o.id = entry.order_id
      WHERE entry.merchant_id = OLD.merchant_id
        AND entry.account_id = OLD.bank_account_id
        AND entry.collection_method = 'bank_transfer'
        AND entry.direction = 'incoming'
        AND entry.allocation = 'unapplied'
        AND o.merchant_id = entry.merchant_id
        AND o.payment_status = 'paid'
        AND o.cancelled_at IS NOT NULL
    ) OR EXISTS (
      SELECT 1 FROM private.paid_order_bank_evidence entry
      JOIN public.orders o ON o.id = entry.order_id
      WHERE entry.merchant_id = OLD.merchant_id
        AND entry.account_id = OLD.bank_account_id
        AND entry.collection_method = 'bank_transfer'
        AND entry.direction = 'incoming'
        AND entry.allocation = 'top_up'
        AND o.merchant_id = entry.merchant_id
        AND o.payment_status = 'paid'
        AND o.cancelled_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM private.paid_order_offline_disbursements claim
          WHERE claim.source_kind = 'cancellation_leg'
            AND claim.source_id = entry.id
            AND claim.evidence_id IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1
          FROM private.paid_order_verified_refund_evidence refund
          JOIN public.transactions refund_transaction
            ON refund_transaction.id = refund.transaction_id
          WHERE refund.order_id = o.id
            AND refund.payment_id = entry.transaction_id
            AND refund.purpose = 'cancellation'
            AND refund.method = entry.collection_method
            AND refund.amount_minor = entry.amount_minor
            AND refund.transaction_id IS NOT NULL
            AND refund_transaction.order_id = o.id
            AND refund_transaction.transaction_type = 'refund'
            AND refund_transaction.status = 'completed'
            AND refund_transaction.metadata->>'verified_refund_evidence_id' = refund.id::text
            AND refund_transaction.metadata->>'payment_transaction_id' = entry.transaction_id::text
        )
    ) OR EXISTS (
      SELECT 1 FROM private.paid_order_bank_evidence entry
      WHERE entry.merchant_id = OLD.merchant_id
        AND entry.account_id = OLD.bank_account_id
        AND entry.collection_method = 'bank_transfer'
        AND entry.direction = 'incoming'
        AND ((entry.bound_order_id IS NOT NULL AND entry.allocation IS NULL
          AND EXISTS (SELECT 1 FROM public.orders o
            WHERE o.id = entry.bound_order_id AND o.merchant_id = entry.merchant_id
              AND o.payment_status = 'paid' AND o.cancelled_at IS NULL
              AND o.shipping_status IN ('pending','processing')
              AND o.shipment_id IS NULL AND o.tracking_number IS NULL
              AND o.shipment_booking_lock_token IS NULL))
          OR (entry.order_id IS NOT NULL AND entry.allocation = 'unapplied'
            AND EXISTS (
              SELECT 1 FROM public.orders o
              WHERE o.id = entry.order_id AND o.merchant_id = entry.merchant_id
                AND o.payment_status = 'paid' AND o.cancelled_at IS NULL
                AND o.shipping_status IN ('pending','processing')
                AND o.shipment_id IS NULL AND o.tracking_number IS NULL
                AND o.shipment_booking_lock_token IS NULL
            ))
          OR (entry.order_id IS NOT NULL AND entry.allocation = 'top_up'
            AND EXISTS (
              SELECT 1 FROM public.orders o
              WHERE o.id = entry.order_id AND o.cancelled_at IS NULL
                AND o.shipping_status IN ('pending','processing')
                AND o.shipment_id IS NULL AND o.tracking_number IS NULL
                AND o.shipment_booking_lock_token IS NULL
            )))
    )
  ) THEN
    RAISE EXCEPTION 'bank_return_claim_open';
  END IF;
  RETURN NEW;
END;
$$;
