import { ArrowRight, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { BUSINESS_TYPES } from '@/config/business-types';
import type { PlatformBlogPost } from '@/lib/platform-blog';
import { asRoute } from '@/lib/routes';

const CATEGORY_HINTS: ReadonlyArray<{
  businessTypeId: string;
  pattern: RegExp;
}> = [
  {
    businessTypeId: 'fashion',
    pattern: /\b(fashion|apparel|clothing|thrift|sneaker|boutique)\b/i,
  },
  {
    businessTypeId: 'electronics',
    pattern: /\b(phone|phones|gadget|gadgets|laptop|electronics|tech)\b/i,
  },
  {
    businessTypeId: 'hair-extensions',
    pattern: /\b(hair|wig|wigs|extensions|bundles)\b/i,
  },
  {
    businessTypeId: 'health-beauty',
    pattern: /\b(beauty|skincare|cosmetics|makeup|fragrance|wellness)\b/i,
  },
  {
    businessTypeId: 'handmade',
    pattern: /\b(handmade|crafts?|artisan|beadwork|crochet|pottery)\b/i,
  },
  {
    businessTypeId: 'food-beverage',
    pattern: /\b(food|grocery|groceries|restaurant|bakery|snacks|drinks)\b/i,
  },
  {
    businessTypeId: 'home-goods',
    pattern: /\b(home|furniture|decor|kitchenware|interior)\b/i,
  },
  {
    businessTypeId: 'pharmaceuticals',
    pattern: /\b(pharmacy|pharmaceuticals|supplement|medicine)\b/i,
  },
];

export function inferOnboardingCategoryFromPost(
  post: Pick<
    PlatformBlogPost,
    'category' | 'keywords' | 'slug' | 'tags' | 'title'
  >
): string | null {
  const validIds = new Set(
    Object.values(BUSINESS_TYPES).map((item) => item.id)
  );
  const haystack = [
    post.category ?? '',
    post.title,
    post.slug.replace(/-/g, ' '),
    ...(post.tags ?? []),
    ...(post.keywords ?? []),
  ].join(' ');

  for (const hint of CATEGORY_HINTS) {
    if (validIds.has(hint.businessTypeId) && hint.pattern.test(haystack)) {
      return hint.businessTypeId;
    }
  }
  return null;
}

export function buildBlogOnboardingHref(
  post: Pick<
    PlatformBlogPost,
    'category' | 'keywords' | 'slug' | 'tags' | 'title'
  >
): string {
  const params = new URLSearchParams({
    source: 'blog',
    article: post.slug,
  });
  const category = inferOnboardingCategoryFromPost(post);
  if (category) {
    params.set('category', category);
  }
  return `/onboarding?${params.toString()}`;
}

export function PlatformBlogOnboardingCta({
  post,
}: {
  post: Pick<
    PlatformBlogPost,
    'category' | 'keywords' | 'slug' | 'tags' | 'title'
  >;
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
