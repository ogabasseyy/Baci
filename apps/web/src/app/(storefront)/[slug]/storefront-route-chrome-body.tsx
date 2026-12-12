'use client';

import type { ExperienceManifest } from '@baci/shared/experience';
import dynamic from 'next/dynamic';
import type React from 'react';
import { Suspense, useState } from 'react';
import {
  getOgabasseyLayoutStyle,
  shouldHideOgabasseyNavigation,
} from '@/components/storefront/ogabassey/storefront-layout-utils';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';
import {
  isCategorizedExperienceProductPath,
  resolveExperienceRoute,
} from '@/lib/experience/route-ownership';
import { LazyExperienceShell } from './lazy-experience-shell';
import { StorefrontNativeChromeVisibilityContext } from './storefront-native-chrome-visibility-context';
import { StorefrontPathnameSync } from './storefront-pathname-sync';
import type { StorefrontShellBridgeState } from './storefront-shell-bridge-context';

const ExperienceUnavailable = dynamic(
  () =>
    import('@/components/storefront/experience/ExperienceUnavailable').then(
      (mod) => mod.ExperienceUnavailable
    ),
  {
    loading: () => (
      <main role="alert">
        <h1>Storefront temporarily unavailable</h1>
        <p role="status">Refresh to load the current store.</p>
        <button type="button" onClick={() => window.location.reload()}>
          Refresh storefront
        </button>
      </main>
    ),
  }
);

function isOwnedByExperience(
  routes: ExperienceManifest['routes'] | null | undefined,
  basePath: string,
  pathname: string | null
): boolean {
  if (!routes || routes.length === 0) {
    return false;
  }

  const resolvedPathname = pathname ?? '';
  const path =
    resolvedPathname === basePath
      ? '/'
      : resolvedPathname.startsWith(`${basePath}/`)
        ? resolvedPathname.slice(basePath.length)
        : null;

  return Boolean(
    path &&
      (resolveExperienceRoute(routes, path) ||
        (routes.some((route) => route.view === 'product') &&
          isCategorizedExperienceProductPath(path)))
  );
}

/**
 * Renders the storefront chrome, Experience takeover gating, and static route
 * body below theme/merchant/cart providers so suspended pathname reads stay
 * bounded without re-rendering outer providers or remounting route children.
 */
export function StorefrontRouteChromeBody({
  bridgeState,
  children,
  dynamicSlot,
  experienceRuntimeEnabled,
  headerSlot,
  shellSnapshot,
}: {
  bridgeState: StorefrontShellBridgeState | null;
  children: React.ReactNode;
  dynamicSlot: React.ReactNode;
  experienceRuntimeEnabled: boolean;
  headerSlot: React.ReactNode;
  shellSnapshot: StorefrontShellSnapshot | null;
}) {
  const [pathname, setPathname] = useState<string | null>(null);

  const readyState = bridgeState?.kind === 'ready' ? bridgeState : null;
  const merchant = shellSnapshot?.merchant ?? null;
  const basePath = shellSnapshot
    ? shellSnapshot.routingMode === 'domain'
      ? ''
      : `/${merchant?.slug ?? ''}`
    : '';
  const experienceRoutes =
    readyState?.experienceState.status === 'ready'
      ? readyState.experienceState.routes
      : null;
  const isExperienceOwned = readyState
    ? isOwnedByExperience(experienceRoutes, basePath, pathname)
    : false;
  const checkoutPath = basePath ? `${basePath}/checkout` : '/checkout';
  const isCheckoutRoute = Boolean(
    pathname &&
      (pathname === checkoutPath || pathname.startsWith(`${checkoutPath}/`))
  );
  const showExperienceUnavailable =
    readyState?.experienceState.status === 'unavailable' && !isCheckoutRoute;
  const isOgabasseyTemplate = merchant?.template_id === OGABASSEY_TEMPLATE_ID;
  const showOgabasseyChrome =
    isOgabasseyTemplate &&
    bridgeState?.kind !== 'unpublished' &&
    !isExperienceOwned &&
    !showExperienceUnavailable;
  const hideNavigation = shouldHideOgabasseyNavigation(pathname);
  const merchantSlug = merchant?.slug ?? null;
  const showNativeChrome =
    bridgeState?.kind !== 'unpublished' &&
    !isExperienceOwned &&
    !showExperienceUnavailable;

  const shellContent = (
    <div
      className={
        showOgabasseyChrome
          ? 'ogabassey-storefront-shell'
          : bridgeState === null
            ? 'contents storefront-pending-shell'
            : 'contents'
      }
      style={
        showOgabasseyChrome && merchant
          ? getOgabasseyLayoutStyle(merchant)
          : undefined
      }
    >
      {bridgeState?.kind ===
      'unpublished' ? null : showExperienceUnavailable ? (
        <ExperienceUnavailable
          checkoutFallback={null}
          checkoutPath={checkoutPath}
        />
      ) : (
        <>
          {!isExperienceOwned ? (
            <div
              className="storefront-header-slot"
              data-hide-navigation={hideNavigation ? 'true' : undefined}
            >
              {headerSlot}
            </div>
          ) : null}
          {/* Keep the element tag as <div> so upgrading showOgabasseyChrome on
              hydration never remounts the committed route tree, while restoring
              the main landmark role for native OgaBassey route bodies. */}
          <div
            key="storefront-route-body"
            className={
              showOgabasseyChrome
                ? 'ogabassey-storefront-main'
                : 'storefront-route-body'
            }
            id={showOgabasseyChrome ? 'main-content' : undefined}
            role={showOgabasseyChrome ? 'main' : undefined}
          >
            {children}
          </div>
        </>
      )}
      {dynamicSlot}
    </div>
  );

  return (
    <StorefrontNativeChromeVisibilityContext.Provider value={showNativeChrome}>
      <Suspense fallback={null}>
        <StorefrontPathnameSync
          onPathnameChange={setPathname}
          scrollBasePath={
            isOgabasseyTemplate && readyState ? basePath : undefined
          }
          canResetScroll={(destination) =>
            (readyState?.experienceState.status !== 'unavailable' ||
              destination === checkoutPath) &&
            !isOwnedByExperience(experienceRoutes, basePath, destination)
          }
        />
      </Suspense>
      {experienceRuntimeEnabled ? (
        <LazyExperienceShell merchantSlug={merchantSlug ?? ''}>
          {shellContent}
        </LazyExperienceShell>
      ) : (
        shellContent
      )}
    </StorefrontNativeChromeVisibilityContext.Provider>
  );
}
