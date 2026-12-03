export function resolveStorefrontOrderDeliveryAdTracking(
  orderAdTrackingPayload: Record<string, unknown> | null,
  canonicalDeliveryMethod: string | null | undefined,
  verifiedMerchantRateKind: 'ship' | 'pickup' | null | undefined
): Record<string, unknown> | null {
  if (
    verifiedMerchantRateKind === 'pickup' &&
    canonicalDeliveryMethod === 'pickup_station'
  ) {
    return {
      ...(orderAdTrackingPayload ?? {}),
      __baci_delivery_method: 'pickup',
    };
  }
  return orderAdTrackingPayload;
}
