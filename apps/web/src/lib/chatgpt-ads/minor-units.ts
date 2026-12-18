export function toChatgptMinorUnits(value: number, currency: string): number {
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    !Intl.supportedValuesOf('currency').includes(currency)
  ) {
    throw new Error('invalid_chatgpt_amount');
  }
  const digits = new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
  }).resolvedOptions().maximumFractionDigits;
  const amount = Math.round(value * 10 ** (digits ?? 2));
  if (!Number.isSafeInteger(amount)) throw new Error('invalid_chatgpt_amount');
  return amount;
}
