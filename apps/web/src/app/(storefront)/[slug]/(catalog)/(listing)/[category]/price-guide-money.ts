import { formatDisplayCurrency } from '@/lib/format-display-currency';
export function money(value: number) {
  return formatDisplayCurrency(value, 'NGN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}
