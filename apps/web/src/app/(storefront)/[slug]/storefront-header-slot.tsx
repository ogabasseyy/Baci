import type { StorefrontLayoutBaseResolution } from './storefront-layout-base-resolver';
import { StorefrontOgabasseyHeaderBridge } from './storefront-ogabassey-header-bridge';

/**
 * Streams the request-scoped header bridge once the merchant base snapshot
 * resolves, without delaying the static PPR shell.
 */
export async function StorefrontHeaderSlot({
  resolveLayoutBase,
}: {
  resolveLayoutBase: () => Promise<StorefrontLayoutBaseResolution>;
}) {
  const { valid, shellSnapshotBase } = await resolveLayoutBase();
  if (!valid || !shellSnapshotBase) {
    return null;
  }

  const isDevelopment = process.env.NODE_ENV === 'development';
  if (!shellSnapshotBase.merchant.is_published && !isDevelopment) {
    return null;
  }

  return (
    <StorefrontOgabasseyHeaderBridge
      merchant={shellSnapshotBase.merchant}
      routingMode={shellSnapshotBase.routingMode}
    />
  );
}
