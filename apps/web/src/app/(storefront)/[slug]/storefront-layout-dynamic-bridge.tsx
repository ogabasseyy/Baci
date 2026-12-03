import { loadUnpublishedStorefront } from '@/components/storefront/unpublished-storefront';
import { resolveBridgeChatwootConfig } from './resolve-bridge-chatwoot-config';
import { resolveBridgeExperienceState } from './resolve-bridge-experience-state';
import { StorefrontBridgeHeadEffects } from './storefront-bridge-head-effects';
import type { StorefrontLayoutBaseResolution } from './storefront-layout-base-resolver';
import { resolveStorefrontLayoutTenant } from './storefront-layout-tenant';
import { StorefrontShellBridgeSync } from './storefront-shell-bridge-sync';
import { StorefrontShellUnpublishedSync } from './storefront-shell-unpublished-sync';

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
      <StorefrontBridgeHeadEffects
        deferPixelsUntilLcp={resolution.isCanonicalHome}
        shellSnapshot={resolution.shellSnapshot}
      />
    </>
  );
}
