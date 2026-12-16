import type React from 'react';
import type { SemanticFooterLink } from './build-footer-category-links';
import { AppStoreBadges } from './components/AppStoreBadges';

interface StorefrontSemanticFooterFallbackProps {
  basePath: string;
  categoryLinks?: readonly SemanticFooterLink[];
  footerRef?: React.RefObject<HTMLElement | null>;
  hideFooterAd?: boolean;
  links: readonly SemanticFooterLink[];
  showAppBadges: boolean;
}

export function StorefrontSemanticFooterFallback({
  basePath,
  categoryLinks = [],
  footerRef,
  hideFooterAd = false,
  links,
  showAppBadges,
}: StorefrontSemanticFooterFallbackProps) {
  const normalizedBasePath = basePath.trim().replace(/\/+$/g, '');
  const hasCategories = categoryLinks.length > 0;
  // Reserves the Ogabassey `<Footer />` height below the pre-footer ad wrapper
  // (`900/560/420px` baseline; `+68px` when the Shop Categories bar is rendered
  // so deferred footer hydration on scroll never shifts document height).
  const minHeightClasses = hasCategories
    ? 'min-h-[968px] md:min-h-[628px] lg:min-h-[488px]'
    : 'min-h-[900px] md:min-h-[560px] lg:min-h-[420px]';

  return (
    <>
      {/* Mirrors `StorefrontDeferredFooterChrome`'s above-footer `FOOTER_BANNER`
          reservation (~200px mobile / ~350px desktop) before the footer so
          activating the deferred subtree never pushes visible footer links down. */}
      {!hideFooterAd && (
        <div
          aria-hidden="true"
          className="min-h-[200px] border-store-border border-t bg-store-background py-4 md:min-h-[350px]"
          data-testid="footer-ad-fallback-reserve"
        />
      )}
      <footer
        ref={footerRef}
        aria-label="Semantic storefront footer"
        className={`${minHeightClasses} border-store-border border-t bg-store-background px-4 py-8 text-store-background-text`}
      >
        {hasCategories && (
          <nav
            aria-label="Shop Categories"
            className="mx-auto mb-6 max-w-[1400px] border-store-border/40 border-b pb-4"
          >
            <h2 className="mb-3 font-bold text-store-background-text text-xs uppercase tracking-wider">
              Shop Categories
            </h2>
            <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {categoryLinks.map(([label, path]) => (
                <li key={path}>
                  <a
                    className="inline-flex min-h-6 min-w-6 items-center justify-center font-medium text-store-background-text/85 underline-offset-4 hover:text-store-primary hover:underline"
                    href={`${normalizedBasePath}${path}`}
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <nav aria-label="Footer navigation" className="mx-auto max-w-[1400px]">
          <ul className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
            {links.map(([label, path]) => (
              <li key={path}>
                <a
                  className="inline-flex min-h-6 min-w-6 items-center justify-center text-store-background-text/75 underline-offset-4 hover:text-store-primary hover:underline"
                  href={`${normalizedBasePath}${path}`}
                >
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {showAppBadges && (
          <div className="mx-auto mt-6 max-w-[1400px]">
            <AppStoreBadges />
          </div>
        )}
      </footer>
    </>
  );
}
