import { getLocationStateAliasCandidates, NIGERIAN_STATES } from '@baci/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchCustomerSavedAddresses } from '@/hooks/fetch-customer-saved-addresses';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';
import type { OrderGiglSelectedPlace } from '@/lib/order-gigl-shipping';

interface Params {
  enabled: boolean;
  customerId?: string | null;
  merchantId?: string;
  userId?: string | null;
}

export function useGiglSavedDeliveryAddress({
  enabled,
  customerId,
  merchantId,
  userId,
}: Params) {
  const query = useQuery({
    queryKey: ['gigl-saved-delivery-address', merchantId, customerId, userId],
    enabled: enabled && Boolean(merchantId && customerId && userId),
    staleTime: 0,
    queryFn: async (): Promise<{
      address: OrderGiglSelectedPlace;
      countryNeedsReview: boolean;
    } | null> => {
      if (!merchantId || !customerId || !userId) return null;
      const saved = findDefaultSavedDeliveryAddress(
        await fetchCustomerSavedAddresses(merchantId, customerId),
        ({ city, state, country_code, country }) => {
          if (!city || !state) return false;
          const countries = [country_code, country]
            .map((value) => value?.trim().toLowerCase() ?? '')
            .filter(Boolean);
          if (countries.length) {
            return countries.every((value) =>
              ['ng', 'nga', 'nigeria'].includes(value)
            );
          }
          // Legacy saved addresses can omit country. Only preview them when
          // their state matches an official name or NG-prefixed code. The
          // shared aliases recognize the Federal Capital Territory and "state" suffixes.
          const aliases = getLocationStateAliasCandidates(state).map((value) =>
            value.toLowerCase()
          );
          return NIGERIAN_STATES.some(
            ({ code, name }) =>
              aliases.includes(code.toLowerCase()) ||
              aliases.includes(name.toLowerCase())
          );
        }
      );
      if (!saved?.city || !saved.state) return null;

      const hasCountryMetadata = Boolean(
        saved.country_code?.trim() || saved.country?.trim()
      );
      return {
        address: {
          address: saved.address,
          city: saved.city,
          state: saved.state,
          // Accepted countryless saved addresses matched NIGERIAN_STATES above;
          // normalize to Nigeria so reusing them clears any stale foreign draft country.
          country: 'Nigeria',
          countryCode: 'NG',
          ...(saved.postal_code ? { postalCode: saved.postal_code } : {}),
          ...(saved.full_name ? { name: saved.full_name } : {}),
          ...(saved.phone ? { phone: saved.phone } : {}),
        },
        countryNeedsReview: !hasCountryMetadata,
      };
    },
  });

  const isLoading = enabled && (query.isLoading || query.isFetching);
  const hasError = enabled && !isLoading && query.isError;
  const saved = enabled && !isLoading && !hasError ? query.data : undefined;
  return {
    address: saved === null ? null : saved?.address,
    countryNeedsReview: saved?.countryNeedsReview ?? false,
    hasError,
    isLoading,
  };
}
