'use client';

import { useParams } from 'next/navigation';
import { lazy, useEffect, useState } from 'react';
import { LazyErrorBoundaryShell } from '@/components/system/lazy-error-boundary-shell';

const StorefrontErrorView = lazy(() => import('./storefront-error-view'));

function resolveFallbackHomeHref(slug?: string): string {
  if (!slug || typeof window === 'undefined') {
    return '/';
  }

  const pathname = window.location.pathname;
  if (pathname === `/${slug}` || pathname.startsWith(`/${slug}/`)) {
    return `/${slug}/`;
  }

  return '/';
}

function StorefrontErrorFallback({ reset }: { reset: () => void }) {
  const params = useParams<{ slug?: string }>();
  const slug = typeof params?.slug === 'string' ? params.slug : undefined;
  const [homeHref, setHomeHref] = useState('/');

  useEffect(() => {
    setHomeHref(resolveFallbackHomeHref(slug));
  }, [slug]);

  return (
    <main className="flex min-h-[60svh] items-center justify-center bg-store-background px-4 py-12 text-store-background-text">
      <section className="w-full max-w-md space-y-4 rounded-3xl border border-store-border p-6 text-center">
        <h1 className="text-2xl font-bold">Something went wrong</h1>
        <p className="text-sm opacity-80">
          We couldn&apos;t load this page. Try again or return to the homepage.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-12 min-w-[48px] items-center justify-center rounded-full bg-store-primary px-6 text-sm font-medium text-store-primary-text cursor-pointer"
          >
            Try Again
          </button>
          <a
            href={homeHref}
            className="inline-flex h-12 min-w-[48px] items-center justify-center rounded-full border border-store-accent px-6 text-sm font-medium text-store-accent"
          >
            Go to Homepage
          </a>
        </div>
      </section>
    </main>
  );
}

/** Lazy storefront boundary wrapper so recovery UI stays off initial JS. */
export default function StorefrontError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <LazyErrorBoundaryShell
      fallback={<StorefrontErrorFallback reset={reset} />}
    >
      <StorefrontErrorView error={error} reset={reset} />
    </LazyErrorBoundaryShell>
  );
}
