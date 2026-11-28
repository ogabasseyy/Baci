import { loadUnpublishedStorefront } from '@/components/storefront/unpublished-storefront';
import {
  resolveStorefrontLayoutTenant,
  type StorefrontLayoutBaseResolution,
} from './storefront-layout-tenant';
import {
  resolveBridgeChatwootConfig,
  resolveBridgeExperienceState,
  StorefrontBridgeHeadEffects,
  StorefrontOgabasseyHeaderBridge,
} from './storefront-shell-bridge-chrome';
import { StorefrontShellBridgeSync } from './storefront-shell-bridge-sync';
import { StorefrontShellUnpublishedSync } from './storefront-shell-unpublished-sync';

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

/**
 * Streams tenant bridge metadata, publication gate markers, and analytics
 * effects inside a sibling null-fallback Suspense boundary.
 */
export async function StorefrontLayoutDynamicBridge({
  params,
  resolveLayoutBase,
}: {
  params: Promise<{ slug: string }>;
  resolveLayoutBase: () => Promise<StorefrontLayoutBaseResolution>;
}) {
  const resolution = await resolveStorefrontLayoutTenant(
    params,
    resolveLayoutBase
  );

  if (resolution.kind === 'unpublished') {
    const StoreNotPublished = await loadUnpublishedStorefront();

    return (
      <>
        <div data-storefront-unpublished-gate="" hidden />
        <StorefrontShellUnpublishedSync appearance={resolution.appearance} />
        <div data-storefront-unpublished-ssr-fallback="">
          <StoreNotPublished businessName={resolution.businessName} />
        </div>
      </>
    );
  }

  const experienceState = await resolveBridgeExperienceState(
    resolution.shellSnapshot.merchant
  );

  return (
    <>
      <StorefrontShellBridgeSync
        appearance={resolution.appearance}
        chatwootConfig={resolveBridgeChatwootConfig(
          resolution.shellSnapshot.merchant
        )}
        experienceState={experienceState}
        shellSnapshot={resolution.shellSnapshot}
      />
      <StorefrontBridgeHeadEffects shellSnapshot={resolution.shellSnapshot} />
    </>
  );
}
