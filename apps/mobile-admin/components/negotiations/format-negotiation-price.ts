import { formatCurrency } from '@/lib/utils';

export function formatNegotiationPrice(
  amount: number,
  currency: string
): string {
  const fractionDigits = Number.isInteger(amount) ? 0 : 2;
  try {
    return formatCurrency(
      amount,
      { minimumFractionDigits: fractionDigits, maximumFractionDigits: 2 },
      currency
    );
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    // Older device runtimes can lack data for a well-formed currency code.
    return [currency, amount.toFixed(fractionDigits)].join(' ');
  }
}
