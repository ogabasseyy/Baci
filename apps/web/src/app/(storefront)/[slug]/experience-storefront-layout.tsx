import { type ReactNode, Suspense } from 'react';
import { DeferredExperienceShell } from '@/components/storefront/experience/deferred-experience-shell';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CategoryNavItem } from '@/lib/cached-categories';
import { loadPublishedExperience } from '@/lib/experience/published-manifest';
import { StorefrontLayoutRenderer } from './storefront-layout-renderer';
export async function ResolvedExperienceStorefrontLayout({
  merchant,
  navigationCategories,
  children,
  preloadHeroLcpImages,
  routingMode,
}: {
  merchant: MerchantData;
  navigationCategories?: readonly CategoryNavItem[];
  children: ReactNode;
  preloadHeroLcpImages: boolean;
  routingMode: 'domain' | 'path';
}) {
  let experience: Awaited<ReturnType<typeof loadPublishedExperience>>;
  try {
    experience = await loadPublishedExperience(merchant);
  } catch {
    const { ExperienceUnavailable } = await import(
      '@/components/storefront/experience/ExperienceUnavailable'
    );
    return (
      <ExperienceUnavailable
        checkoutPath={
          routingMode === 'domain' ? '/checkout' : `/${merchant.slug}/checkout`
        }
        checkoutFallback={
          <StorefrontLayoutRenderer
            merchant={merchant}
            navigationCategories={navigationCategories}
            preloadHeroLcpImages={preloadHeroLcpImages}
            routingMode={routingMode}
          >
            {children}
          </StorefrontLayoutRenderer>
        }
      />
    );
  }
  if (!experience)
    return (
      <StorefrontLayoutRenderer
        merchant={merchant}
        navigationCategories={navigationCategories}
        preloadHeroLcpImages={preloadHeroLcpImages}
        routingMode={routingMode}
      >
        {children}
      </StorefrontLayoutRenderer>
    );
  const { ExperienceLayoutSwitch } = await import(
    '@/components/storefront/experience/experience-layout-switch'
  );
  return (
    <DeferredExperienceShell merchantSlug={merchant.slug ?? ''}>
      <ExperienceLayoutSwitch
        routes={experience.routes}
        basePath={routingMode === 'domain' ? '' : `/${merchant.slug}`}
        nativeLayout={
          <StorefrontLayoutRenderer
            merchant={merchant}
            navigationCategories={navigationCategories}
            preloadHeroLcpImages={preloadHeroLcpImages}
            routingMode={routingMode}
          >
            {children}
          </StorefrontLayoutRenderer>
        }
      >
        {children}
      </ExperienceLayoutSwitch>
    </DeferredExperienceShell>
  );
}

export function ExperienceStorefrontLayout(
  props: Parameters<typeof ResolvedExperienceStorefrontLayout>[0]
) {
  return (
    <Suspense fallback={<main role="status">Loading storefront…</main>}>
      <ResolvedExperienceStorefrontLayout {...props} />
    </Suspense>
  );
}
