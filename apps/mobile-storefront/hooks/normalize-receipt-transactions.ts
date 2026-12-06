type ReceiptOrderTransactionType = 'payment' | 'refund';

interface RawReceiptTransaction {
  amount: number;
  created_at: string | null;
  description: string | null;
  metadata: { payment_method?: string } | null;
  transaction_type?: string | null;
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
  return transactions?.map((transaction) => ({
    ...transaction,
    transaction_type: normalizeReceiptTransactionType(
      transaction.transaction_type
    ),
  }));
}
