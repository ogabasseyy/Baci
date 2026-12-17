import { getCountryByCode } from '@/lib/countries';
import type { MerchantCurrencySource } from '@/lib/resolve-merchant-currency';

// Standard uploads target the US. Other domestic markets are preview-only
// until OpenAI confirms the seller's integration and currency.
export function businessHubMarket(merchant: MerchantCurrencySource) {
  const country = getCountryByCode(merchant.country?.trim() ?? '')?.code;
  if (!country) return;
  return {
    country,
    enabled:
      country === 'US' &&
      merchant.payout_currency?.trim().toUpperCase() === 'USD',
  };
}
