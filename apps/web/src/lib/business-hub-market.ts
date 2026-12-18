import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getCountryByCode } from '@/lib/countries';
import type { MerchantCurrencySource } from '@/lib/resolve-merchant-currency';

// Business Hub lists NG for Ogabassey's feed. Keep the NGN pilot scoped to
// the resolved merchant, independent of the requested URL or shop slug.
export function businessHubMarket(
  merchant: MerchantCurrencySource & { id?: string }
) {
  const country = getCountryByCode(merchant.country?.trim() ?? '')?.code;
  if (!country) return;
  const currency = merchant.payout_currency?.trim().toUpperCase();
  return {
    country,
    enabled:
      (country === 'US' && currency === 'USD') ||
      (merchant.id === OGABASSEY_MERCHANT_ID &&
        country === 'NG' &&
        currency === 'NGN'),
  };
}
