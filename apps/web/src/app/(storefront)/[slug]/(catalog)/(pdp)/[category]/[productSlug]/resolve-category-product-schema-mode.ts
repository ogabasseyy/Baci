import type { CachedMerchant } from '@/lib/cached-data';
import { normalizeCountryCode } from '@/lib/normalize-country-code';
import {
  buildOfferShippingDetailsFromRates,
  type ProductSchemaShippingDetails,
} from '@/lib/product-schema-shipping';
import type { Product } from '@/lib/products';
import { buildMerchantSenderInfo } from '@/lib/shipping/merchant-sender-location';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import {
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
} from '@/lib/storefront-product/fetch-cached-gigl-schema-benchmark-rates';
import { fetchCachedMerchantZoneSchemaRates } from '@/lib/storefront-product/fetch-cached-merchant-zone-schema-rates';
import { getProductPriceRange } from '@/lib/storefront-product-price-seo';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

const SYNCHRONOUS_MERCHANT_ZONE_PRECHECK_TIMEOUT_MS = 300;

export type CategoryProductSchemaMode =
  | {
      mode: 'synchronous';
      shippingDetails: ProductSchemaShippingDetails | undefined;
    }
  | {
      mode: 'defer_gigl';
    };

function withFastZoneTimeout<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => undefined);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error('Synchronous merchant zone precheck timeout')),
      SYNCHRONOUS_MERCHANT_ZONE_PRECHECK_TIMEOUT_MS
    );
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}

/**
 * Keeps `Product` / `ProductGroup` JSON-LD synchronous in the initial HTML
 * whenever shipping is free, merchant zone rates resolve (or fail closed), or
 * GIGL benchmark quotes cannot possibly resolve for the product (non-NG, GIGL
 * disabled, missing/>30kg weight, spanning variant price range, or missing
 * merchant sender state/city). Only defers behind `<Suspense>` when live GIGL
 * benchmark quotes are genuinely resolvable for this exact product.
 */
export async function resolveCategoryProductSchemaMode({
  currency,
  merchant,
  product,
  trustProfile,
}: {
  currency: string;
  merchant: CachedMerchant;
  product: Product;
  trustProfile: MerchantTrustProfile;
}): Promise<CategoryProductSchemaMode> {
  const shippingPolicy = trustProfile.shippingPolicy;
  if (!shippingPolicy || shippingPolicy.shippingFeeType === 'free') {
    return { mode: 'synchronous', shippingDetails: undefined };
  }

  const normalizedCountry = normalizeCountryCode(merchant.country || 'NG');
  const normalizedCurrency = currency.trim().toUpperCase();
  if (!normalizedCountry || !/^[A-Z]{3}$/.test(normalizedCurrency)) {
    return { mode: 'synchronous', shippingDetails: undefined };
  }

  const priceRange = getProductPriceRange(product);
  const minProductPrice = priceRange?.min ?? product.price;
  const maxProductPrice = priceRange?.max ?? product.price;

  try {
    const {
      rates: merchantRates,
      enabledProviderCodes,
      hasConfiguredMerchantRates,
    } = await withFastZoneTimeout(
      fetchCachedMerchantZoneSchemaRates({
        merchantId: merchant.id,
        country: normalizedCountry,
        currency: normalizedCurrency,
        subtotal: minProductPrice,
        minSubtotal: minProductPrice,
        maxSubtotal: maxProductPrice,
      })
    );

    if (merchantRates.length > 0) {
      return {
        mode: 'synchronous',
        shippingDetails: buildOfferShippingDetailsFromRates(
          merchantRates,
          trustProfile
        ),
      };
    }

    if (hasConfiguredMerchantRates) {
      return { mode: 'synchronous', shippingDetails: undefined };
    }

    const canResolveGiglForProduct =
      Array.isArray(enabledProviderCodes) &&
      enabledProviderCodes.includes('GIGL') &&
      isGiglRuntimeConfigured() &&
      shippingPolicy.shippingFeeType === 'calculated' &&
      normalizedCountry === 'NG' &&
      normalizedCurrency === 'NGN' &&
      minProductPrice === maxProductPrice;

    if (!canResolveGiglForProduct) {
      return { mode: 'synchronous', shippingDetails: undefined };
    }

    const weightKg = productWeightToKg(
      product.weight_value,
      product.weight_unit
    );
    const sender = buildMerchantSenderInfo({
      businessAddress: merchant.business_address ?? null,
      businessName: merchant.business_name ?? null,
      phone: merchant.phone ?? null,
      registeredAddress:
        merchant.registered_address ?? trustProfile.registeredAddress ?? null,
      stateCode:
        (merchant as CachedMerchant & { state_code?: string | null })
          .state_code ?? null,
    });

    if (
      resolveExactGiglWeightKg(weightKg) === null ||
      resolveExactGiglItemValueNgn(maxProductPrice) === null ||
      !sender?.city.trim() ||
      !sender.state.trim()
    ) {
      return { mode: 'synchronous', shippingDetails: undefined };
    }

    return { mode: 'defer_gigl' };
  } catch {
    return { mode: 'synchronous', shippingDetails: undefined };
  }
}
