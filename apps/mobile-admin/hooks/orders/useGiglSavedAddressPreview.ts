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
  const { data } = useQuery(
    orderGiglPreviewQueryOptions(
      orderId && receiver ? { orderId, cacheScope, receiver } : null
    )
  );
  return data && isOrderGiglQuoteFresh(data.quote) ? data.quote : undefined;
}
