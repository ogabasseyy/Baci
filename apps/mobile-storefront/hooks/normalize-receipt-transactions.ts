type ReceiptOrderTransactionType = 'payment' | 'refund';

interface RawReceiptTransaction {
  amount: number;
  created_at: string | null;
  description: string | null;
  metadata: { payment_method?: string } | null;
  transaction_type?: string | null;
  status?: string | null;
}

function normalizeReceiptTransactionType(
  transactionType: string | null | undefined
): ReceiptOrderTransactionType | undefined {
  if (transactionType === 'payment' || transactionType === 'refund') {
    return transactionType;
  }
  return undefined;
}

/**
 * Narrows nullable or unrecognized RPC transaction types to the
 * `ReceiptOrder` union expected by the shared HTML receipt generator.
 */
export function normalizeReceiptTransactions<T extends RawReceiptTransaction>(
  transactions: readonly T[] | null | undefined
) {
  // Web account receipts admit refunds only at 'completed'. The 'success'
  // alias used for settled payments does not confirm a refund.
  return transactions
    ?.filter(
      (row) => row.transaction_type !== 'refund' || row.status === 'completed'
    )
    .map((transaction) => ({
      ...transaction,
      transaction_type: normalizeReceiptTransactionType(
        transaction.transaction_type
      ),
    }));
}
