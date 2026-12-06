import type {
  OrderAmendmentPayment,
  OrderAmendmentRefund,
} from '@/components/orders/order-details.types';

interface Transaction {
  id: string | null;
  amount: number | string | null;
  created_at: string | null;
  gateway: string | null;
  gateway_reference: string | null;
  metadata: unknown;
  transaction_type: string | null;
  status: string | null;
}

const methodLabels = {
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  credit_direct: 'Credit Direct',
  pos: 'POS',
} as const;

// Legacy verified tender used the allocation's UUID as its ledger reference.
const legacyTenderReference = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function getOrderAmendmentTransactions(transactions: Transaction[]) {
  const amendment_payments: OrderAmendmentPayment[] = [];
  const amendment_refunds: OrderAmendmentRefund[] = [];
  // The payment summary is order-wide. The audit arrays only show item changes.
  let refundedMinor = 0;

  for (const transaction of transactions) {
    const { id, created_at: recordedAt, metadata } = transaction;
    const amount = Number(transaction.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const settledRefund =
      transaction.transaction_type === 'refund' &&
      (transaction.status === 'completed' || transaction.status === 'refunded');
    if (settledRefund) refundedMinor += Math.round(amount * 100);
    if (
      !id ||
      !recordedAt ||
      !metadata ||
      typeof metadata !== 'object' ||
      Array.isArray(metadata)
    ) {
      continue;
    }
    const fields = metadata as Record<string, unknown>;
    const entry = { id, amount, recordedAt };
    const method = fields.payment_method;
    const isOfflineMethod =
      method === 'cash' || method === 'pos' || method === 'bank_transfer';
    const amendmentId = fields.paid_order_amendment_id;
    const isJournaledDelta =
      transaction.gateway === 'manual' &&
      typeof amendmentId === 'string' &&
      transaction.gateway_reference === `amendment-delta:${amendmentId}`;
    if (
      transaction.transaction_type === 'payment' &&
      (transaction.status === 'success' ||
        transaction.status === 'completed') &&
      isOfflineMethod &&
      (isJournaledDelta ||
        (transaction.gateway === 'manual' &&
          typeof amendmentId === 'string' &&
          legacyTenderReference.test(transaction.gateway_reference ?? '')))
    ) {
      amendment_payments.push({ ...entry, method: methodLabels[method] });
    } else if (settledRefund) {
      if (
        transaction.status === 'completed' &&
        isJournaledDelta &&
        isOfflineMethod
      ) {
        amendment_refunds.push({
          ...entry,
          method: methodLabels[method],
          merchantRecorded: true,
        });
      } else if (typeof fields.paid_order_amendment_refund_id === 'string') {
        amendment_refunds.push({
          ...entry,
          provider: transaction.gateway === 'paystack' ? 'Paystack' : undefined,
          reference: transaction.gateway_reference?.trim() || undefined,
        });
      } else if (typeof fields.verified_refund_evidence_id === 'string') {
        // This marker is written only for verified refunds on an amended order,
        // including the remaining refund after a cancellation.
        const refundMethod = fields.method;
        const knownMethod =
          refundMethod === 'credit_direct' ||
          refundMethod === 'bank_transfer' ||
          refundMethod === 'cash' ||
          refundMethod === 'pos';
        amendment_refunds.push({
          ...entry,
          method: knownMethod ? methodLabels[refundMethod] : undefined,
        });
      }
    }
  }

  return {
    amount_refunded: refundedMinor / 100,
    amendment_payments,
    amendment_refunds,
  };
}
