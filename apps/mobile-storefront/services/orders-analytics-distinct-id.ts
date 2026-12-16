import { normalizePostHogDistinctId } from '@baci/shared/contracts';
import { getPostHog } from './analytics-core';
import { storefrontMeasurement } from './storefront-measurement';

export function resolveCheckoutAnalyticsDistinctId(
  authenticatedUserId?: string | null
): string | undefined {
  try {
    const client = typeof getPostHog === 'function' ? getPostHog() : null;
    const sdkDistinctId = normalizePostHogDistinctId(client?.getDistinctId?.());
    if (sdkDistinctId) {
      return sdkDistinctId;
    }
  } catch {
    // Fall back to authenticated measurement/user identity if PostHog throws.
  }
  const measurementId =
    typeof storefrontMeasurement?.account?.id === 'string'
      ? storefrontMeasurement.account.id
      : undefined;
  return (
    normalizePostHogDistinctId(measurementId) ??
    normalizePostHogDistinctId(authenticatedUserId)
  );
}
