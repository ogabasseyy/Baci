import { useQuery } from '@tanstack/react-query';
import { fetchCustomerSavedAddresses } from '@/hooks/customers-data';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';
import type { OrderGiglSelectedPlace } from '@/lib/order-gigl-shipping';
import { sanitizePhone } from '@/lib/sanitize';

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
    queryFn: async (): Promise<OrderGiglSelectedPlace | null> => {
      if (!merchantId || !customerId || !userId) return null;
      const saved = findDefaultSavedDeliveryAddress(
        await fetchCustomerSavedAddresses(merchantId, customerId),
        ({ city, state, country_code, country }) => {
          const destinationCountry = country_code?.trim() || country?.trim();
          return Boolean(
            city?.trim() &&
              state?.trim() &&
              (!destinationCountry ||
                ['ng', 'nga', 'nigeria'].includes(
                  destinationCountry.toLowerCase()
                ))
          );
        }
      );
      if (!saved?.city?.trim() || !saved.state?.trim()) return null;

      const phone = sanitizePhone(saved.phone ?? '');
      return {
        address: saved.address,
        city: saved.city.trim(),
        state: saved.state.trim(),
        ...(phone ? { phone } : {}),
      };
    },
  });

  return {
    address: enabled ? query.data : undefined,
    hasError: enabled && query.isError,
    isLoading: enabled && query.isLoading,
  };
}
