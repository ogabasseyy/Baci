import type { ReceiptOrder } from '@baci/shared';
import type { ReceiptDetail } from '@/types/receipt';

/**
 * Narrows nullable or unrecognized transaction_type strings on receipt detail
 * rows to the union expected by ReceiptOrder before HTML generation.
 */
export function normalizeReceiptTransactions(
  transactions: ReceiptDetail['transactions']
): ReceiptOrder['transactions'] {
  return transactions?.map((tx) => ({
    ...tx,
    transaction_type:
      tx.transaction_type === 'payment' || tx.transaction_type === 'refund'
        ? tx.transaction_type
        : undefined,
  }));
}
