import { useQuery } from '@tanstack/react-query';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';
import type { OrderGiglSelectedPlace } from '@/lib/order-gigl-shipping';
import { supabase } from '@/lib/supabase';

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
      const { data, error } = await supabase
        .from('customers')
        .select('saved_addresses')
        .eq('merchant_id', merchantId)
        .eq('id', customerId)
        .is('deleted_at', null)
        .maybeSingle();
      if (error) throw error;

      const saved = findDefaultSavedDeliveryAddress(data?.saved_addresses);
      if (!saved?.city?.trim() || !saved.state?.trim()) return null;
      // The recovery editor applies street and locality, while retaining the
      // order's country. Leave international destinations for manual review.
      const country = saved.country_code?.trim() || saved.country?.trim();
      if (
        country &&
        !['ng', 'nga', 'nigeria'].includes(country.toLowerCase())
      ) {
        return null;
      }

      return {
        address: saved.address,
        city: saved.city.trim(),
        state: saved.state.trim(),
      };
    },
  });

  return {
    address: enabled ? query.data : undefined,
    isLoading: enabled && query.isLoading,
  };
}
