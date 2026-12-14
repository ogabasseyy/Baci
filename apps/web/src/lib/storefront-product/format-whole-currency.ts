import { formatDisplayCurrency } from '@/lib/format-display-currency';

export function formatWholeCurrency(price: number, currency: string): string {
  const normalizedCurrency = currency.trim().toUpperCase();
  const isNgn = normalizedCurrency === 'NGN';
  const amount = isNgn ? Math.round(price) : price;
  return formatDisplayCurrency(amount, normalizedCurrency, {
    ...(isNgn ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
  });
}
