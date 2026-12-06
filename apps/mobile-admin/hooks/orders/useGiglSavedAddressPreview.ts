import { useQuery } from '@tanstack/react-query';
import { orderGiglPreviewQueryOptions } from '@/lib/order-gigl-preview-cache';
import type { OrderGiglReceiver } from '@/lib/order-gigl-shipping';
import { isOrderGiglQuoteFresh } from '@/lib/order-gigl-shipping-state';

export function useGiglSavedAddressPreview({
  orderId,
  cacheScope,
  receiver,
}: {
  orderId?: string;
  cacheScope: string;
  receiver?: OrderGiglReceiver;
}) {
  const { data, isFetching, isRefetchError, isRefetching, refetch } = useQuery(
    orderGiglPreviewQueryOptions(
      orderId && receiver ? { orderId, cacheScope, receiver } : null
    )
  );
  const quote =
    data && isOrderGiglQuoteFresh(data.quote) ? data.quote : undefined;
  return {
    quote,
    isLoading: !quote && isFetching,
    refresh: () => refetch({ cancelRefetch: false, throwOnError: false }),
    isRefreshing: isRefetching,
    refreshFailed: isRefetchError,
  };
}
