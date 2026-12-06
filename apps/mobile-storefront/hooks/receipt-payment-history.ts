import type { ReceiptOrder } from '@baci/shared';
import type { ReceiptDetail } from '@/types/receipt';

export function mapReceiptPaymentHistory(
  transactions: ReceiptDetail['transactions']
): NonNullable<ReceiptOrder['transactions']> {
  return transactions
    .filter(
      ({ transaction_type, status }) =>
        transaction_type !== 'refund' || status === 'completed'
    )
    .map(({ amount, created_at, description, metadata, transaction_type }) => ({
      amount,
      created_at,
      description,
      metadata,
      ...((transaction_type === 'payment' || transaction_type === 'refund') && {
        transaction_type,
      }),
    }));
}
