'use client';

import { ArrowRight, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { asRoute } from '@/lib/routes';
import {
  type BlogOnboardingPostInput,
  buildBlogOnboardingHref,
} from './build-blog-onboarding-href';

export function PlatformBlogStickyCta({
  post,
}: {
  post: BlogOnboardingPostInput;
}) {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) {
    return null;
  }

  const href = buildBlogOnboardingHref(post);

  return (
    <aside
      aria-label="Mobile store builder bar"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 py-3 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden"
    >
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">
            Build your store with AI
          </p>
          <p className="truncate text-xs text-muted-foreground">
            Free storefront preview — no card needed
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={asRoute(href)}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
          >
            Preview store
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss store builder bar"
            className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
