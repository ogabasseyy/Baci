import type { QueryClient } from '@tanstack/react-query';

export function invalidateMerchantAgentOrderQueries(
  queryClient: QueryClient,
  orderId?: string
): void {
  void queryClient.invalidateQueries({ queryKey: ['orders'] });
  void queryClient.invalidateQueries({ queryKey: ['order-counts'] });
  void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
  if (orderId) {
    void queryClient.invalidateQueries({ queryKey: ['order'] });
  }
}

export function invalidateMerchantAgentProductQueries(
  queryClient: QueryClient,
  productId?: string
): void {
  void queryClient.invalidateQueries({ queryKey: ['products'] });
  void queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
  if (productId) {
    // Product detail queries use ['product', merchantId, productId].
    void queryClient.invalidateQueries({ queryKey: ['product'] });
  }
}
