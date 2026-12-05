import type React from 'react';
import { loadUnpublishedStorefront } from '@/components/storefront/unpublished-storefront';
import { resolveStorefrontLayoutTenant } from './storefront-layout-tenant';
import { StorefrontShellFrame } from './storefront-shell-frame';
import { StorefrontThemeFrame } from './storefront-theme-frame';

// Test fixture for resolved tenant snapshots. Keep this alternate tree out of the streamed route.
export async function StorefrontLayoutContent(props: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const resolution = await resolveStorefrontLayoutTenant(props.params);

  if (resolution.kind === 'unpublished') {
    const StoreNotPublished = await loadUnpublishedStorefront();

    return (
      <StorefrontThemeFrame appearance={resolution.appearance}>
        <StoreNotPublished businessName={resolution.businessName} />
      </StorefrontThemeFrame>
    );
  }

  return (
    <StorefrontThemeFrame appearance={resolution.appearance}>
      <StorefrontShellFrame
        // Page-level resource hints own LCP preloads. Keeping the shared
        // layout disabled prevents home hero hints from leaking onto nested routes.
        preloadHeroLcpImages={false}
        shellSnapshot={resolution.shellSnapshot}
      >
        {props.children}
      </StorefrontShellFrame>
    </StorefrontThemeFrame>
  );
}
