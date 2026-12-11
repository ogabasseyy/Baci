import type { Metadata, Viewport } from 'next';
import type React from 'react';
import { Suspense } from 'react';
import { ShellChromeLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { StorefrontLcpCopyStyle } from '@/app/(storefront)/storefront-lcp-copy-style';
import { AdAttributionCapture } from '@/components/storefront/ad-attribution-capture';
import {
  DEFAULT_STOREFRONT_APPEARANCE,
  type StorefrontAppearance,
} from '@/components/storefront/storefront-appearance';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { getExperienceStorefrontRuntime } from '@/lib/experience/storefront-runtime';
import { isValidMerchantIdentifier } from '@/lib/validation';
import { buildStorefrontMerchantMetadata } from './build-storefront-merchant-metadata';
import { StorefrontHeaderSlot } from './storefront-header-slot';
import { createStorefrontLayoutBaseResolver } from './storefront-layout-base-resolver';
import { StorefrontLayoutDynamicBridge } from './storefront-layout-dynamic-bridge';
import { StorefrontPprStaticShell } from './storefront-ppr-static-shell';
import { StorefrontClientShell } from './storefront-shell-entry';

// Storefront SSR runs next to Supabase primary (eu-west-1 / dub1 via vercel.json).

const STORE_NOT_FOUND_METADATA: Metadata = {
  title: 'Store Not Found',
  // Replace root metadata alternates so noindex fallback pages do not inherit a canonical.
  alternates: null,
  robots: {
    index: false,
    follow: true,
  },
  // Replace root verification so platform google-adsense-account meta does not bleed onto fallback pages.
  verification: {},
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    return STORE_NOT_FOUND_METADATA;
  }

  // Keep metadata cacheable; the streamed shell validates the request separately.
  const merchant = await getRequestScopedMerchant(slug);

  if (!merchant) {
    return STORE_NOT_FOUND_METADATA;
  }

  return buildStorefrontMerchantMetadata(merchant, slug);
}

/** Static viewport for Next.js 16+ PPR compatibility. */
export function generateViewport(): Viewport {
  return {
    width: 'device-width',
    initialScale: 1,
  };
}

export default function StorefrontLayout(props: {
  children: React.ReactNode;
  fallbackAppearance?: StorefrontAppearance;
  loadingFallback?: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const {
    fallbackAppearance = DEFAULT_STOREFRONT_APPEARANCE,
    loadingFallback,
  } = props;
  // Undefined uses the shared conservative shell; explicit null opts out for
  // routes that intentionally need no static visual fallback.
  const fallbackContent =
    loadingFallback === undefined ? <ShellChromeLoading /> : loadingFallback;
  const experienceRuntimeEnabled = Boolean(getExperienceStorefrontRuntime());
  const resolveLayoutBase = createStorefrontLayoutBaseResolver(props.params);

  return (
    <>
      <StorefrontLcpCopyStyle />
      {/*
        Early ad-click attribution capture (PR-ATTR). Kept OUTSIDE the Suspense
        boundary so it lands in the PPR static shell / first-flush HTML for every
        storefront route and runs before hydration — independent of the dynamic
        tenant-resolution leg below. Cloudflare strips the middleware Set-Cookie on
        cached ad landings, so this client-side capture posts click IDs to
        `/api/attr`, which re-sets the cookie via HTTP.
      */}
      <AdAttributionCapture />
      {/*
        Render route children directly inside the static shell (never trapped
        behind `B:0` / hidden `S:0`), while header resolution and tenant shell
        hydration stream in sibling null-fallback Suspense slots so Next 16/PPR
        keeps metadata boundaries intact (E936-safe) and first-paint LCP heroes
        commit immediately.
      */}
      <StorefrontPprStaticShell
        appearance={fallbackAppearance}
        loadingFallback={fallbackContent}
      >
        <StorefrontClientShell
          dynamicSlot={
            <Suspense fallback={null}>
              <StorefrontLayoutDynamicBridge
                params={props.params}
                resolveLayoutBase={resolveLayoutBase}
              />
            </Suspense>
          }
          experienceRuntimeEnabled={experienceRuntimeEnabled}
          fallbackAppearance={fallbackAppearance}
          headerSlot={
            <Suspense fallback={null}>
              <StorefrontHeaderSlot resolveLayoutBase={resolveLayoutBase} />
            </Suspense>
          }
        >
          {props.children}
        </StorefrontClientShell>
      </StorefrontPprStaticShell>
    </>
  );
}
