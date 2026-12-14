import { formatDisplayCurrency } from '@/lib/format-display-currency';
import { getProductSeoMoneyCandidates } from '@/lib/get-product-seo-money-candidates';

export function formatOgabasseySerpStartingPrice(
  minPrice: number,
  hasRange: boolean,
  currency: string
): { amount: number; formattedAmount: string; label: string } {
  const normalizedCurrency = currency.trim().toUpperCase();
  const isNgn = normalizedCurrency === 'NGN';
  const amount = isNgn ? Math.round(minPrice) : minPrice;
  const formattedAmount = formatDisplayCurrency(amount, normalizedCurrency, {
    ...(isNgn ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
  });
  return {
    amount,
    formattedAmount,
    label: hasRange ? `From ${formattedAmount}` : formattedAmount,
  };
}

export function textMentionsCurrencyAmount(
  text: string,
  targetAmount: number,
  currency: string
): boolean {
  const normalizedCurrency = currency.trim().toUpperCase();
  return getProductSeoMoneyCandidates(text).some(
    (candidate) =>
      candidate.amount !== null &&
      candidate.currencies.includes(normalizedCurrency) &&
      Math.round(candidate.amount) === Math.round(targetAmount)
  );
}

export function productIdentityHasSameCurrencyDenomination(
  productName: string,
  currency: string
): boolean {
  const normalizedCurrency = currency.trim().toUpperCase();
  return getProductSeoMoneyCandidates(productName).some(
    (candidate) =>
      candidate.amount !== null &&
      candidate.currencies.includes(normalizedCurrency)
  );
}

export function buyingGuidance(category?: string | null): string | undefined {
  switch (category) {
    case 'gift-cards':
      return 'Check the denomination and match the card to your account region before buying.';
    case 'nintendo-switch':
    case 'nintendo-switch-2':
    case 'playstation-4':
    case 'playstation-5':
      return 'Check the edition and confirm compatibility with your console before ordering.';
    case 'accessories':
    case 'memory-cards':
      return 'Check the model number and confirm compatibility with your device before ordering.';
    case 'laptops':
    case 'desktops':
      return 'Compare the processor, RAM, storage and condition for the exact model you need.';
    case 'smartphones':
    case 'tablets':
      return 'Check the storage, network support and condition of your chosen model before buying.';
    case 'cameras':
      return 'Check the camera model and what comes in the box before comparing kit prices.';
    default:
      return undefined;
  }
}
