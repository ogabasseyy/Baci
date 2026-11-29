import { ArrowRight, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { asRoute } from '@/lib/routes';
import {
  type BlogOnboardingPostInput,
  buildBlogOnboardingHref,
} from './build-blog-onboarding-href';

export function PlatformBlogOnboardingCta({
  post,
}: {
  post: BlogOnboardingPostInput;
}) {
  const href = buildBlogOnboardingHref(post);

  return (
    <aside
      aria-label="Start your Baci store"
      className="mt-12 rounded-2xl border border-primary/20 bg-primary/5 p-6 sm:p-8"
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-xl space-y-2">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
            <Sparkles className="size-3.5" aria-hidden="true" />
            AI Store Builder
          </p>
          <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            Launch your online store in 2 minutes
          </h2>
          <p className="text-sm text-muted-foreground">
            Chat with Baci to pick your store name, generate a starter logo, and
            preview your live storefront — free to start, no card required.
          </p>
        </div>
        <Link
          href={asRoute(href)}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
        >
          Preview your store
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </aside>
  );
}
