import { Skeleton } from '@/components/ui/skeleton';
import type { ReactNode } from 'react';
import {
  ProductDetailSkeleton,
  ProductGridSkeleton,
  StorefrontHeaderSkeleton,
} from '@/components/ui/skeletons';
import {
  pageSkeletonBodyBarStyle,
  pageSkeletonBodyCardStyle,
  pageSkeletonContainerStyle,
  pageSkeletonHeadingBarStyle,
  pageSkeletonHeroCardStyle,
  pageSkeletonSubheadingBarStyle,
  shellChromeFrameActionStyle,
  shellChromeFrameLogoStyle,
  shellChromeFrameNavItemStyle,
  shellChromeFrameNavStyle,
  shellChromeFrameSearchStyle,
  shellChromeFrameStyle,
  shellChromeFrameTopStyle,
  shellChromeLoadingBarStyle,
  shellChromeLoadingStyle,
} from './storefront-loading-styles';

export { HomeRouteLoading } from './home-route-loading';

interface ShellChromeLoadingProps {
  /** Optional tenant-provided mobile hero banner painted in the static shell (md only). */
  mobileHero?: ReactNode;
  showChromeFrame?: boolean;
  showLoadingBar?: boolean;
}

function LoadingStatus({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status" aria-label={label} aria-live="polite" className="block">
      {children}
    </div>
  );
}

export function ShellChromeLoading({
  mobileHero,
  showChromeFrame = false,
  showLoadingBar = true,
}: ShellChromeLoadingProps = {}) {
  return (
    <LoadingStatus label="Loading storefront chrome">
      <div
        className="storefront-shell-loading"
        style={shellChromeLoadingStyle}
      >
        {showChromeFrame ? (
          <div
            aria-hidden="true"
            className="storefront-shell-loading__chrome"
            style={shellChromeFrameStyle}
          >
            <div style={shellChromeFrameTopStyle}>
              <div style={shellChromeFrameLogoStyle} />
              <div style={shellChromeFrameSearchStyle} />
              <div style={shellChromeFrameActionStyle} />
              <div style={shellChromeFrameActionStyle} />
            </div>
            <div style={shellChromeFrameNavStyle}>
              <div style={shellChromeFrameNavItemStyle} />
              <div style={shellChromeFrameNavItemStyle} />
              <div style={shellChromeFrameNavItemStyle} />
            </div>
          </div>
        ) : null}
        {mobileHero ? (
          <div
            aria-hidden="true"
            className="storefront-shell-loading__mobile-hero md:hidden"
          >
            {mobileHero}
          </div>
        ) : null}
        {showLoadingBar ? (
          <div
            className="storefront-shell-loading__bar"
            style={shellChromeLoadingBarStyle}
          />
        ) : null}
      </div>
    </LoadingStatus>
  );
}

export function CatalogListingLoading() {
  return (
    <LoadingStatus label="Loading product listing">
      <div className="min-h-screen bg-white">
        <StorefrontHeaderSkeleton />
        <main className="container mx-auto px-4 py-8">
          <div className="mb-8 space-y-4">
            <Skeleton className="h-10 w-56 bg-gray-200" shimmer />
            <Skeleton className="h-4 w-full max-w-2xl bg-gray-200" shimmer />
          </div>
          <ProductGridSkeleton columns={4} count={8} />
        </main>
      </div>
    </LoadingStatus>
  );
}

export function ProductDetailRouteLoading() {
  return (
    <LoadingStatus label="Loading product page">
      <div className="min-h-screen bg-white">
        <StorefrontHeaderSkeleton />
        <div className="container mx-auto px-4 py-8">
          <ProductDetailSkeleton />
        </div>
      </div>
    </LoadingStatus>
  );
}

export function BlogListingRouteLoading() {
  return (
    <LoadingStatus label="Loading blog posts">
      <div className="min-h-screen bg-background pb-20 pt-4">
        <div className="mx-auto max-w-[1400px] px-4 pt-8 md:px-6 md:pt-12">
          <div className="mb-12 overflow-hidden rounded-4xl border border-border bg-card p-6 shadow-sm md:p-8">
            <Skeleton
              className="h-[320px] w-full rounded-3xl bg-muted md:h-[420px]"
              shimmer
            />
            <div className="mt-8 space-y-4">
              <Skeleton className="h-4 w-28 bg-muted" shimmer />
              <Skeleton className="h-10 w-full max-w-3xl bg-muted" shimmer />
              <Skeleton className="h-5 w-full max-w-2xl bg-muted" shimmer />
            </div>
          </div>

          <div className="mb-10 flex gap-3 overflow-x-auto pb-2">
            {Array.from({ length: 6 }).map((_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Static fallback pills
              <Skeleton key={index} className="h-10 w-28 shrink-0 rounded-full bg-muted" shimmer />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Static fallback cards
              <div key={index} className="overflow-hidden rounded-2xl border border-border bg-card p-4 shadow-sm">
                <Skeleton className="h-64 w-full rounded-[1.25rem] bg-muted" shimmer />
                <div className="mt-5 space-y-3">
                  <Skeleton className="h-3 w-1/2 bg-muted" shimmer />
                  <Skeleton className="h-7 w-full bg-muted" shimmer />
                  <Skeleton className="h-7 w-4/5 bg-muted" shimmer />
                  <Skeleton className="h-4 w-full bg-muted" shimmer />
                  <Skeleton className="h-4 w-2/3 bg-muted" shimmer />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </LoadingStatus>
  );
}

export function BlogPostRouteLoading() {
  return (
    <LoadingStatus label="Loading blog post">
      <div className="min-h-screen bg-background">
        <div className="border-b border-border bg-background">
          <div className="container mx-auto px-4 py-4">
            <Skeleton className="h-4 w-28 bg-muted/40" shimmer />
          </div>
        </div>

        <main className="container mx-auto px-4 py-8">
          <article className="mx-auto max-w-6xl overflow-hidden rounded-3xl border border-border bg-card text-card-foreground p-6 shadow-sm md:p-10 md:px-12">
            <Skeleton
              className="mb-8 aspect-video w-full rounded-2xl bg-muted/30 ogabassey-blog-post-hero-frame"
              shimmer
            />
            <div className="mb-8 space-y-4">
              {['h-5 w-20 rounded-full', 'h-9 w-3/4', 'h-9 w-1/2'].map(
                (cls, idx) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: Static fallback header lines
                  <Skeleton key={idx} className={`${cls} bg-muted/40`} shimmer />
                )
              )}
              <div className="flex items-center gap-3 pt-2">
                <Skeleton className="size-10 rounded-full bg-muted/40" shimmer />
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-24 bg-muted/40" shimmer />
                  <Skeleton className="h-3 w-32 bg-muted/30" shimmer />
                </div>
              </div>
            </div>
            <div className="space-y-4">
              {['w-full', 'w-full', 'w-5/6', 'w-full', 'w-4/5'].map(
                (cls, idx) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: Static fallback lines
                  <Skeleton key={idx} className={`h-4 ${cls} bg-muted/40`} shimmer />
                )
              )}
            </div>
          </article>
        </main>
      </div>
    </LoadingStatus>
  );
}

function renderPageSkeletonStatus(label: string) {
  return (
    <LoadingStatus label={label}>
      <div
        aria-hidden="true"
        className="space-y-4 bg-store-background px-4 py-8 md:px-8"
        style={pageSkeletonContainerStyle}
      >
        <div
          className="space-y-3 rounded-3xl border border-store-border bg-store-background-text/5 p-6 md:p-8"
          style={pageSkeletonHeroCardStyle}
        >
          <Skeleton
            className="h-8 w-3/4 max-w-72 bg-store-background-text/10"
            style={pageSkeletonHeadingBarStyle}
          />
          <Skeleton
            className="h-4 w-2/3 max-w-96 bg-store-background-text/10"
            style={pageSkeletonSubheadingBarStyle}
          />
        </div>
        <div
          className="rounded-2xl border border-store-border p-6 md:p-8"
          style={pageSkeletonBodyCardStyle}
        >
          <Skeleton
            className="h-32 bg-store-background-text/5"
            style={pageSkeletonBodyBarStyle}
          />
        </div>
      </div>
    </LoadingStatus>
  );
}

export function ContentRouteLoading() {
  return renderPageSkeletonStatus('Loading page content');
}

export function CommerceRouteLoading() {
  return renderPageSkeletonStatus('Loading commerce page');
}

export function CustomerRouteLoading() {
  return renderPageSkeletonStatus('Loading customer page');
}

export function UtilityRouteLoading() {
  return renderPageSkeletonStatus('Loading utility page');
}
